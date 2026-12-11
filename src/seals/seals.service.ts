import {
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Evidence, Role, VerificationResult } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import * as QRCode from 'qrcode';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { verifyChain } from '../custody/custody-hash';
import { CustodyService } from '../custody/custody.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildPublicView, PublicVerification } from './public-view';

/** Tokens are URL-safe random strings; anything else is rejected before touching the database. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

@Injectable()
export class SealsService {
  private readonly logger = new Logger(SealsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly custody: CustodyService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Issues a new verification label. If the item already has an active one,
   * it is revoked in the same transaction (both changes go into the chain),
   * so there is never more than one valid QR code per item.
   */
  async issue(evidenceId: string, user: AuthUser, baseUrl: string, fixedToken?: string) {
    const evidence = await this.getEvidenceOrThrow(evidenceId);
    this.assertHolderOrAdmin(evidence, user);

    const seal = await this.prisma.$transaction(async (tx) => {
      await this.custody.lockEvidence(tx, evidenceId);

      const active = await tx.evidenceSeal.findFirst({ where: { evidenceId, revokedAt: null } });
      if (active) {
        await this.custody.append(tx, {
          evidenceId,
          action: 'SEAL_REVOKED',
          actorId: user.id,
          notes: 'Replaced by a new label',
        });
        await tx.evidenceSeal.update({
          where: { id: active.id },
          data: { revokedAt: new Date(), revokeReason: 'Replaced by a new label' },
        });
      }

      const event = await this.custody.append(tx, {
        evidenceId,
        action: 'SEAL_ISSUED',
        actorId: user.id,
        notes: 'Verification label issued',
      });

      return tx.evidenceSeal.create({
        data: {
          evidenceId,
          // 24 random bytes -> 32 URL-safe characters. Unguessable.
          // (fixedToken is only used by the demo seed, so the QR printed on the
          // project's landing page keeps working after a re-seed.)
          token: fixedToken && TOKEN_PATTERN.test(fixedToken) ? fixedToken : randomBytes(24).toString('base64url'),
          issuedById: user.id,
          // The label includes its own SEAL_ISSUED event.
          chainLength: event.sequence,
          chainHead: event.hash,
        },
      });
    });

    return this.labelFor(seal.id, baseUrl);
  }

  async revoke(evidenceId: string, sealId: string, reason: string | undefined, user: AuthUser) {
    const evidence = await this.getEvidenceOrThrow(evidenceId);
    this.assertHolderOrAdmin(evidence, user);

    await this.prisma.$transaction(async (tx) => {
      await this.custody.lockEvidence(tx, evidenceId);
      const seal = await tx.evidenceSeal.findFirst({ where: { id: sealId, evidenceId, revokedAt: null } });
      if (!seal) throw new NotFoundException('No active label with this id');

      await this.custody.append(tx, {
        evidenceId,
        action: 'SEAL_REVOKED',
        actorId: user.id,
        notes: reason ? `Label revoked: ${reason}` : 'Label revoked',
      });
      await tx.evidenceSeal.update({
        where: { id: sealId },
        data: { revokedAt: new Date(), revokeReason: reason ?? null },
      });
    });
    return this.list(evidenceId);
  }

  async list(evidenceId: string) {
    await this.getEvidenceOrThrow(evidenceId);
    return this.prisma.evidenceSeal.findMany({
      where: { evidenceId },
      orderBy: { issuedAt: 'desc' },
      select: {
        id: true,
        issuedAt: true,
        revokedAt: true,
        revokeReason: true,
        chainLength: true,
        issuedBy: { select: { id: true, name: true, role: true } },
        _count: { select: { verifications: true } },
      },
    });
  }

  /** Data for the printable label of the item's active seal. */
  async activeLabel(evidenceId: string, baseUrl: string) {
    await this.getEvidenceOrThrow(evidenceId);
    const seal = await this.prisma.evidenceSeal.findFirst({
      where: { evidenceId, revokedAt: null },
      select: { id: true },
    });
    if (!seal) throw new NotFoundException('This item has no active label yet');
    return this.labelFor(seal.id, baseUrl);
  }

  async verifications(evidenceId: string) {
    await this.getEvidenceOrThrow(evidenceId);
    return this.prisma.verificationLog.findMany({
      where: { seal: { evidenceId } },
      orderBy: { verifiedAt: 'desc' },
      take: 50,
      select: { id: true, result: true, verifiedAt: true, userAgent: true, sealId: true },
    });
  }

  /**
   * The public check behind the QR code. No login. Recomputes the whole
   * chain on every scan (never trusts a cached "ok"), returns only the
   * privacy-safe view, and logs the scan.
   */
  async publicVerify(token: string, meta: { ip?: string; userAgent?: string }): Promise<PublicVerification> {
    if (!TOKEN_PATTERN.test(token)) throw new NotFoundException({ status: 'NOT_FOUND' });

    const seal = await this.prisma.evidenceSeal.findUnique({
      where: { token },
      include: { evidence: { include: { case: { select: { caseNumber: true } } } } },
    });
    if (!seal) throw new NotFoundException({ status: 'NOT_FOUND' });

    if (seal.revokedAt) {
      await this.logScan(seal.id, 'REVOKED', meta);
      throw new GoneException({
        status: 'REVOKED',
        revokedAt: seal.revokedAt,
        evidenceCode: seal.evidence.evidenceCode,
      });
    }

    const [events, files] = await Promise.all([
      this.prisma.custodyEvent.findMany({
        where: { evidenceId: seal.evidenceId },
        orderBy: { sequence: 'asc' },
        include: { actor: { select: { role: true } } },
      }),
      this.prisma.evidenceFile.findMany({
        where: { evidenceId: seal.evidenceId },
        orderBy: { createdAt: 'asc' },
        select: { sha256: true, mimeType: true, sizeBytes: true, createdAt: true },
      }),
    ]);

    const userIds = [...new Set(events.flatMap((e) => [e.fromUserId, e.toUserId]).filter(Boolean))] as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, role: true } });

    const chain = verifyChain(events);
    const view = buildPublicView({
      evidence: seal.evidence,
      seal,
      events,
      files,
      rolesById: new Map(users.map((u) => [u.id, u.role])),
      chain,
    });

    await this.logScan(seal.id, view.status, meta);
    return view;
  }

  // ---------- helpers ----------

  private async labelFor(sealId: string, baseUrl: string) {
    const seal = await this.prisma.evidenceSeal.findUniqueOrThrow({
      where: { id: sealId },
      include: {
        evidence: { include: { case: { select: { caseNumber: true, title: true } } } },
        issuedBy: { select: { name: true, role: true } },
      },
    });
    const verifyUrl = `${baseUrl.replace(/\/$/, '')}/verify/#${seal.token}`;
    const qrSvg = await QRCode.toString(verifyUrl, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });

    return {
      sealId: seal.id,
      verifyUrl,
      qrSvg,
      issuedAt: seal.issuedAt,
      issuedBy: seal.issuedBy,
      chainLength: seal.chainLength,
      chainHead: seal.chainHead,
      evidence: {
        id: seal.evidence.id,
        code: seal.evidence.evidenceCode,
        type: seal.evidence.type,
        collectedAt: seal.evidence.collectedAt,
        caseNumber: seal.evidence.case.caseNumber,
      },
    };
  }

  /** Logging a scan must never break the verification itself. */
  private async logScan(sealId: string, result: VerificationResult, meta: { ip?: string; userAgent?: string }) {
    try {
      const secret = this.config.getOrThrow<string>('JWT_SECRET');
      await this.prisma.verificationLog.create({
        data: {
          sealId,
          result,
          ipHash: meta.ip ? createHash('sha256').update(`${meta.ip}:${secret}`).digest('hex') : null,
          userAgent: meta.userAgent?.slice(0, 200) ?? null,
        },
      });
    } catch (err) {
      this.logger.warn(`Could not log verification: ${(err as Error).message}`);
    }
  }

  private async getEvidenceOrThrow(id: string) {
    const evidence = await this.prisma.evidence.findUnique({ where: { id } });
    if (!evidence) throw new NotFoundException('Evidence not found');
    return evidence;
  }

  private assertHolderOrAdmin(evidence: Evidence, user: AuthUser) {
    if (user.role !== Role.ADMIN && evidence.currentHolderId !== user.id) {
      throw new ForbiddenException('Only the current holder of this evidence can manage its labels');
    }
  }
}
