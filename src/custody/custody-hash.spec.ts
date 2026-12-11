import { computeEventHash, GENESIS_HASH, HashableCustodyEvent, verifyChain } from './custody-hash';

type StoredEvent = HashableCustodyEvent & { hash: string };

/** Builds a valid chain the same way CustodyService.append does. */
function buildChain(actions: string[]): StoredEvent[] {
  const events: StoredEvent[] = [];
  let prevHash = GENESIS_HASH;
  actions.forEach((action, i) => {
    const e: HashableCustodyEvent = {
      evidenceId: '11111111-1111-1111-1111-111111111111',
      sequence: i + 1,
      action,
      actorId: '22222222-2222-2222-2222-222222222222',
      notes: `step ${i + 1}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 10, i)),
      prevHash,
    };
    const hash = computeEventHash(e);
    events.push({ ...e, hash });
    prevHash = hash;
  });
  return events;
}

describe('custody hash chain', () => {
  it('produces the same hash for the same data (deterministic)', () => {
    const [e] = buildChain(['COLLECTED']);
    expect(computeEventHash(e)).toBe(e.hash);
    expect(e.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('links each event to the previous one', () => {
    const chain = buildChain(['COLLECTED', 'TRANSFERRED', 'STATUS_CHANGED']);
    expect(chain[0].prevHash).toBe(GENESIS_HASH);
    expect(chain[1].prevHash).toBe(chain[0].hash);
    expect(chain[2].prevHash).toBe(chain[1].hash);
  });

  it('accepts an untouched chain', () => {
    const result = verifyChain(buildChain(['COLLECTED', 'FILE_ATTACHED', 'TRANSFERRED', 'STATUS_CHANGED']));
    expect(result).toEqual({ valid: true, eventsChecked: 4 });
  });

  it('accepts an empty chain', () => {
    expect(verifyChain([]).valid).toBe(true);
  });

  it('detects an edited field', () => {
    const chain = buildChain(['COLLECTED', 'TRANSFERRED', 'STATUS_CHANGED']);
    chain[1].notes = 'handed to someone else';
    const result = verifyChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
    expect(result.reason).toMatch(/modified/);
  });

  it('detects an edit even if the attacker recomputes that event hash', () => {
    const chain = buildChain(['COLLECTED', 'TRANSFERRED', 'STATUS_CHANGED']);
    chain[1].notes = 'forged';
    chain[1].hash = computeEventHash(chain[1]);
    // Event 2 now looks fine on its own, but event 3 still points to the old hash.
    const result = verifyChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.reason).toMatch(/prevHash/);
  });

  it('detects a deleted event', () => {
    const chain = buildChain(['COLLECTED', 'TRANSFERRED', 'STATUS_CHANGED']);
    chain.splice(1, 1);
    const result = verifyChain(chain);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/missing/);
  });

  it('detects a changed timestamp', () => {
    const chain = buildChain(['COLLECTED', 'TRANSFERRED']);
    chain[0].createdAt = new Date(chain[0].createdAt.getTime() - 3600_000);
    expect(verifyChain(chain).valid).toBe(false);
  });
});
