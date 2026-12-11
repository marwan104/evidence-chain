import { Injectable, NotFoundException } from '@nestjs/common';
import { CustodyAction, EvidenceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { computeEventHash, GENESIS_HASH, verifyChain } from './custody-hash';

export interface AppendCustodyInput {
  evidenceId: string;
  action: CustodyAction;
  actorId: string;
  fromUserId?: string | null;
  toUserId?: string | null;
  fromStatus?: EvidenceStatus | null;
  toStatus?: EvidenceStatus | null;
  fileSha256?: string | null;
  notes?: string | null;
}

@Injectable()
export class CustodyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Appends one event to an item's chain. MUST be called inside a
   * transaction (tx) together with the change it records, so the change
   * and its audit entry are saved together or not at all.
   *
   * Concurrency: two requests for the same item could both read the same
   * "last event" and both write sequence N+1 with the same prevHash —
   * forking the chain. To prevent that we take a row lock on the evidence
   * row first (SELECT ... FOR UPDATE). The second request waits until the
   * first commits, then reads the new last event. This is pessimistic
   * locking. UNIQUE(evidenceId, sequence) is a second safety net.
   */
  async append(tx: Prisma.TransactionClient, input: AppendCustodyInput) {
    await this.lockEvidence(tx, input.evidenceId);

    const last = await tx.custodyEvent.findFirst({
      where: { evidenceId: input.evidenceId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true, hash: true },
    });

    const event = {
      evidenceId: input.evidenceId,
      sequence: (last?.sequence ?? 0) + 1,
      action: input.action,
      actorId: input.actorId,
      fromUserId: input.fromUserId ?? null,
      toUserId: input.toUserId ?? null,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      fileSha256: input.fileSha256 ?? null,
      notes: input.notes ?? null,
      createdAt: new Date(),
      prevHash: last?.hash ?? GENESIS_HASH,
    };

    return tx.custodyEvent.create({ data: { ...event, hash: computeEventHash(event) } });
  }

  /**
   * Row lock on the evidence item until the transaction ends. Call it first
   * when a transaction must read state (e.g. the active seal) before
   * appending; locking again later in the same transaction is free.
   */
  async lockEvidence(tx: Prisma.TransactionClient, evidenceId: string) {
    await tx.$queryRaw`SELECT id FROM "evidence" WHERE id = ${evidenceId}::uuid FOR UPDATE`;
  }

  async listForEvidence(evidenceId: string) {
    await this.ensureEvidenceExists(evidenceId);
    return this.prisma.custodyEvent.findMany({
      where: { evidenceId },
      orderBy: { sequence: 'asc' },
      include: { actor: { select: { id: true, name: true, role: true } } },
    });
  }

  async verify(evidenceId: string) {
    await this.ensureEvidenceExists(evidenceId);
    const events = await this.prisma.custodyEvent.findMany({
      where: { evidenceId },
      orderBy: { sequence: 'asc' },
    });
    return { evidenceId, ...verifyChain(events), verifiedAt: new Date() };
  }

  private async ensureEvidenceExists(id: string) {
    const exists = await this.prisma.evidence.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException('Evidence not found');
  }
}
