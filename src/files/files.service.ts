import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { CustodyService } from '../custody/custody.service';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOWED_TYPES_LABEL, detectFileType } from './file-signature';
import { StorageService } from './storage.service';

const uploaderSummary = { select: { id: true, name: true, role: true } } as const;

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly custody: CustodyService,
  ) {}

  /**
   * 1. Check the real type from the bytes.
   * 2. Hash the bytes with SHA-256 — this is the file's fingerprint.
   * 3. Save to storage, then save the record + a FILE_ATTACHED custody event
   *    (which includes the hash) in one transaction.
   * If the database step fails, the file is deleted so no orphan is left.
   */
  async upload(evidenceId: string, file: Express.Multer.File | undefined, user: AuthUser) {
    if (!file) throw new BadRequestException('No file uploaded (field name must be "file")');

    const evidence = await this.prisma.evidence.findUnique({ where: { id: evidenceId }, select: { status: true } });
    if (!evidence) throw new NotFoundException('Evidence not found');
    if (evidence.status === 'ARCHIVED') throw new BadRequestException('Cannot attach files to archived evidence');

    const detected = detectFileType(file.buffer);
    if (!detected) throw new BadRequestException(`Unsupported file type. Allowed: ${ALLOWED_TYPES_LABEL}`);

    const originalName = file.originalname.slice(0, 255);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const storageKey = await this.storage.save(file.buffer, detected.ext, detected.mime);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // ORDER MATTERS: append the custody event FIRST. It takes the
        // exclusive row lock on the evidence (SELECT ... FOR UPDATE).
        // If we inserted the file row first, the foreign key would take a
        // shared lock on the same evidence row, and two parallel uploads
        // would each hold a shared lock while waiting for the exclusive
        // one -> deadlock (found by the parallel-upload e2e test).
        await this.custody.append(tx, {
          evidenceId,
          action: 'FILE_ATTACHED',
          actorId: user.id,
          fileSha256: sha256,
          notes: `Attached ${originalName}`,
        });
        return tx.evidenceFile.create({
          data: {
            evidenceId,
            originalName,
            mimeType: detected.mime,
            sizeBytes: file.size,
            sha256,
            storageKey,
            uploadedById: user.id,
          },
          include: { uploadedBy: uploaderSummary },
        });
      });
    } catch (err) {
      await this.storage.remove(storageKey);
      throw err;
    }
  }

  list(evidenceId: string) {
    return this.prisma.evidenceFile.findMany({
      where: { evidenceId },
      orderBy: { createdAt: 'desc' },
      include: { uploadedBy: uploaderSummary },
    });
  }

  async getForDownload(evidenceId: string, fileId: string) {
    const file = await this.findFile(evidenceId, fileId);
    const stream = await this.storage.read(file.storageKey);
    if (!stream) throw new NotFoundException('File is missing from storage');
    return { file, stream };
  }

  /** Re-hashes the stored bytes and compares with the hash recorded at upload time. */
  async verify(evidenceId: string, fileId: string) {
    const file = await this.findFile(evidenceId, fileId);
    const base = { fileId: file.id, originalName: file.originalName, recordedSha256: file.sha256, verifiedAt: new Date() };

    const currentSha256 = await this.storage.hashStored(file.storageKey);
    if (currentSha256 === null) {
      return { ...base, currentSha256: null, intact: false, reason: 'File is missing from storage' };
    }
    const intact = currentSha256 === file.sha256;
    return {
      ...base,
      currentSha256,
      intact,
      ...(intact ? {} : { reason: 'File content changed after upload' }),
    };
  }

  private async findFile(evidenceId: string, fileId: string) {
    const file = await this.prisma.evidenceFile.findFirst({ where: { id: fileId, evidenceId } });
    if (!file) throw new NotFoundException('File not found');
    return file;
  }
}
