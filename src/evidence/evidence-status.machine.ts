import { EvidenceStatus, Role } from '@prisma/client';

/**
 * Evidence lifecycle as a state machine. Any move that is not listed here
 * is rejected, e.g. COLLECTED -> EXAMINED (skipping the lab) is impossible.
 *
 *   COLLECTED -> IN_TRANSIT -> IN_LAB -> EXAMINED -> ARCHIVED
 *                    ^           |  ^        |
 *                    +-----------+  +--------+   (sent back / re-examined)
 */
export const STATUS_TRANSITIONS: Record<EvidenceStatus, EvidenceStatus[]> = {
  COLLECTED: ['IN_TRANSIT'],
  IN_TRANSIT: ['IN_LAB'],
  IN_LAB: ['EXAMINED', 'IN_TRANSIT'],
  EXAMINED: ['ARCHIVED', 'IN_LAB'],
  ARCHIVED: [],
};

/** Only examiners (or admins) can sign off an examination or archive an item. */
const RESTRICTED: Partial<Record<EvidenceStatus, Role[]>> = {
  EXAMINED: ['EXAMINER', 'ADMIN'],
  ARCHIVED: ['EXAMINER', 'ADMIN'],
};

export function canTransition(from: EvidenceStatus, to: EvidenceStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

export function roleCanSetStatus(role: Role, to: EvidenceStatus): boolean {
  const allowed = RESTRICTED[to];
  return !allowed || allowed.includes(role);
}
