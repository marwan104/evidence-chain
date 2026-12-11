import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CaseStatus, Evidence, Prisma, Role } from '@prisma/client';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { paginated } from '../common/dto/pagination.dto';
import { formatReference } from '../common/utils/reference-number';
import { CustodyService } from '../custody/custody.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ChangeEvidenceStatusDto,
  CreateEvidenceDto,
  ListEvidenceQueryDto,
  TransferCustodyDto,
} from './dto/evidence.dto';
import { canTransition, roleCanSetStatus } from './evidence-status.machine';

const userSummary = { select: { id: true, name: true, role: true } } as const;

/** Allow small clock differences between a field device and the server. */
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface CreateEvidenceResult {
  evidence: Evidence;
  /** false when an item with the same clientId already existed (idempotent replay). */
  created: boolean;
}

@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly custody: CustodyService,
  ) {}

  /**
   * Creates an evidence item and its first custody event (COLLECTED) in one
   * transaction.
   *
   * Idempotency: if the device sends a clientId we first look it up. But a
   * plain "check, then insert" has a race — two retries arriving together
   * would both pass the check. So the real guarantee is the UNIQUE
   * constraint on clientId: the second insert fails with P2002 and we
   * return the item the first request created.
   */
  async create(caseId: string, dto: CreateEvidenceDto, user: AuthUser): Promise<CreateEvidenceResult> {
    if (dto.clientId) {
      const existing = await this.prisma.evidence.findUnique({ where: { clientId: dto.clientId } });
      if (existing) return this.replay(existing, caseId);
    }

    const theCase = await this.prisma.case.findUnique({ where: { id: caseId }, select: { status: true } });
    if (!theCase) throw new NotFoundException('Case not found');
    if (theCase.status === CaseStatus.CLOSED) {
      throw new BadRequestException('Cannot add evidence to a closed case');
    }

    const collectedAt = dto.collectedAt ? new Date(dto.collectedAt) : new Date();
    if (collectedAt.getTime() > Date.now() + MAX_CLOCK_SKEW_MS) {
      throw new BadRequestException('collectedAt cannot be in the future');
    }

    try {
      const evidence = await this.prisma.$transaction(async (tx) => {
        const [{ nextval }] = await tx.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('evidence_code_seq')`;

        const created = await tx.evidence.create({
          data: {
            evidenceCode: formatReference('EVD', nextval),
            clientId: dto.clientId,
            caseId,
            type: dto.type,
            description: dto.description,
            location: dto.location,
            collectedAt,
            collectedById: user.id,
            currentHolderId: user.id,
          },
        });

        await this.custody.append(tx, {
          evidenceId: created.id,
          action: 'COLLECTED',
          actorId: user.id,
          toUserId: user.id,
          toStatus: 'COLLECTED',
          notes: dto.location ? `Collected at: ${dto.location}` : 'Collected',
        });

        return created;
      });
      return { evidence, created: true };
    } catch (err) {
      if (dto.clientId && isUniqueViolationOn(err, 'clientId')) {
        const existing = await this.prisma.evidence.findUniqueOrThrow({ where: { clientId: dto.clientId } });
        return this.replay(existing, caseId);
      }
      throw err;
    }
  }

  async findAll(q: ListEvidenceQueryDto, user: AuthUser) {
    const where: Prisma.EvidenceWhereInput = {
      ...(q.caseId && { caseId: q.caseId }),
      ...(q.status && { status: q.status }),
      ...(q.holder === 'me' && { currentHolderId: user.id }),
      ...(q.search && {
        OR: [
          { evidenceCode: { contains: q.search, mode: 'insensitive' } },
          { description: { contains: q.search, mode: 'insensitive' } },
        ],
      }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.evidence.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: {
          case: { select: { id: true, caseNumber: true, title: true } },
          currentHolder: userSummary,
          _count: { select: { files: true } },
        },
      }),
      this.prisma.evidence.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  async findOne(id: string) {
    const found = await this.prisma.evidence.findUnique({
      where: { id },
      include: {
        case: { select: { id: true, caseNumber: true, title: true, status: true } },
        collectedBy: userSummary,
        currentHolder: userSummary,
        files: { orderBy: { createdAt: 'desc' }, include: { uploadedBy: userSummary } },
      },
    });
    if (!found) throw new NotFoundException('Evidence not found');
    return found;
  }

  /** Hand the item to another person. Only the current holder (or an admin) can do this. */
  async transfer(id: string, dto: TransferCustodyDto, user: AuthUser) {
    const evidence = await this.getOrThrow(id);
    this.assertHolderOrAdmin(evidence, user);

    if (evidence.status === 'ARCHIVED') throw new BadRequestException('Archived evidence cannot be transferred');
    if (dto.toUserId === evidence.currentHolderId) {
      throw new BadRequestException('This user already holds the evidence');
    }
    const recipient = await this.prisma.user.findUnique({ where: { id: dto.toUserId } });
    if (!recipient || !recipient.isActive) throw new BadRequestException('Recipient is not an active user');

    return this.prisma.$transaction(async (tx) => {
      await this.custody.append(tx, {
        evidenceId: id,
        action: 'TRANSFERRED',
        actorId: user.id,
        fromUserId: evidence.currentHolderId,
        toUserId: recipient.id,
        notes: dto.notes,
      });
      // Conditional update = optimistic check: only succeeds if nobody else
      // changed the holder since we read it.
      const updated = await tx.evidence.updateMany({
        where: { id, currentHolderId: evidence.currentHolderId },
        data: { currentHolderId: recipient.id },
      });
      if (updated.count === 0) throw new ConflictException('Evidence was modified by someone else, please retry');
      return this.findOneTx(tx, id);
    });
  }

  async changeStatus(id: string, dto: ChangeEvidenceStatusDto, user: AuthUser) {
    const evidence = await this.getOrThrow(id);
    this.assertHolderOrAdmin(evidence, user);

    if (!canTransition(evidence.status, dto.status)) {
      throw new BadRequestException(`Invalid status change: ${evidence.status} -> ${dto.status}`);
    }
    if (!roleCanSetStatus(user.role, dto.status)) {
      throw new ForbiddenException(`Your role cannot set status ${dto.status}`);
    }

    return this.prisma.$transaction(async (tx) => {
      await this.custody.append(tx, {
        evidenceId: id,
        action: 'STATUS_CHANGED',
        actorId: user.id,
        fromStatus: evidence.status,
        toStatus: dto.status,
        notes: dto.notes,
      });
      const updated = await tx.evidence.updateMany({
        where: { id, status: evidence.status },
        data: { status: dto.status },
      });
      if (updated.count === 0) throw new ConflictException('Evidence was modified by someone else, please retry');
      return this.findOneTx(tx, id);
    });
  }

  private async getOrThrow(id: string) {
    const evidence = await this.prisma.evidence.findUnique({ where: { id } });
    if (!evidence) throw new NotFoundException('Evidence not found');
    return evidence;
  }

  private assertHolderOrAdmin(evidence: Evidence, user: AuthUser) {
    if (user.role !== Role.ADMIN && evidence.currentHolderId !== user.id) {
      throw new ForbiddenException('Only the current holder of this evidence can do that');
    }
  }

  private replay(existing: Evidence, caseId: string): CreateEvidenceResult {
    if (existing.caseId !== caseId) {
      throw new ConflictException('clientId was already used for evidence in a different case');
    }
    return { evidence: existing, created: false };
  }

  private findOneTx(tx: Prisma.TransactionClient, id: string) {
    return tx.evidence.findUniqueOrThrow({
      where: { id },
      include: { currentHolder: userSummary, collectedBy: userSummary },
    });
  }
}

function isUniqueViolationOn(err: unknown, field: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const target = err.meta?.target;
  return Array.isArray(target) ? target.includes(field) : String(target ?? '').includes(field);
}
