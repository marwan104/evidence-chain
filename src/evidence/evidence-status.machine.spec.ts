import { canTransition, roleCanSetStatus } from './evidence-status.machine';

describe('evidence status machine', () => {
  it.each([
    ['COLLECTED', 'IN_TRANSIT'],
    ['IN_TRANSIT', 'IN_LAB'],
    ['IN_LAB', 'EXAMINED'],
    ['IN_LAB', 'IN_TRANSIT'],
    ['EXAMINED', 'ARCHIVED'],
    ['EXAMINED', 'IN_LAB'],
  ] as const)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it.each([
    ['COLLECTED', 'EXAMINED'], // skipping the lab
    ['COLLECTED', 'ARCHIVED'],
    ['IN_TRANSIT', 'COLLECTED'], // going back in time
    ['ARCHIVED', 'IN_LAB'], // archived is final
    ['EXAMINED', 'EXAMINED'],
  ] as const)('rejects %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it('only examiners and admins can sign off an examination', () => {
    expect(roleCanSetStatus('EXAMINER', 'EXAMINED')).toBe(true);
    expect(roleCanSetStatus('ADMIN', 'EXAMINED')).toBe(true);
    expect(roleCanSetStatus('FIELD_OFFICER', 'EXAMINED')).toBe(false);
    expect(roleCanSetStatus('FIELD_OFFICER', 'ARCHIVED')).toBe(false);
  });

  it('any role can move items in transit', () => {
    expect(roleCanSetStatus('FIELD_OFFICER', 'IN_TRANSIT')).toBe(true);
  });
});
