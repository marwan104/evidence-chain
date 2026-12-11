import { createHash } from 'crypto';

/** prevHash of the very first event in every chain. */
export const GENESIS_HASH = '0'.repeat(64);

/** The fields of a custody event that are protected by its hash. */
export interface HashableCustodyEvent {
  evidenceId: string;
  sequence: number;
  action: string;
  actorId: string;
  fromUserId?: string | null;
  toUserId?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  fileSha256?: string | null;
  notes?: string | null;
  createdAt: Date;
  prevHash: string;
}

/**
 * SHA-256 over the event's fields in a FIXED order, plus the previous
 * event's hash. Because each hash includes the one before it, editing any
 * old event changes its hash and breaks every link after it — like a
 * blockchain, but in a normal SQL table.
 */
export function computeEventHash(e: HashableCustodyEvent): string {
  const canonical = JSON.stringify([
    e.evidenceId,
    e.sequence,
    e.action,
    e.actorId,
    e.fromUserId ?? null,
    e.toUserId ?? null,
    e.fromStatus ?? null,
    e.toStatus ?? null,
    e.fileSha256 ?? null,
    e.notes ?? null,
    e.createdAt.toISOString(),
    e.prevHash,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

export interface ChainVerification {
  valid: boolean;
  eventsChecked: number;
  brokenAtSequence?: number;
  reason?: string;
}

/**
 * Walks the chain from the first event and checks three things per event:
 *  1. sequence numbers have no gaps (no event was removed),
 *  2. prevHash points at the previous event's hash (links are intact),
 *  3. the stored hash matches a fresh hash of the fields (nothing was edited).
 * Events must be sorted by sequence ascending.
 */
export function verifyChain(events: (HashableCustodyEvent & { hash: string })[]): ChainVerification {
  let expectedPrev = GENESIS_HASH;

  for (let i = 0; i < events.length; i++) {
    const e = events[i];

    if (e.sequence !== i + 1) {
      return fail(i, e.sequence, `Expected sequence ${i + 1} but found ${e.sequence} — an event is missing`);
    }
    if (e.prevHash !== expectedPrev) {
      return fail(i, e.sequence, 'prevHash does not match the previous event — the chain was re-linked');
    }
    if (computeEventHash(e) !== e.hash) {
      return fail(i, e.sequence, 'Stored hash does not match the event data — the event was modified');
    }
    expectedPrev = e.hash;
  }

  return { valid: true, eventsChecked: events.length };
}

function fail(index: number, sequence: number, reason: string): ChainVerification {
  return { valid: false, eventsChecked: index + 1, brokenAtSequence: sequence, reason };
}
