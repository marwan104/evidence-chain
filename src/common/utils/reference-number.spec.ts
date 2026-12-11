import { formatReference } from './reference-number';

describe('formatReference', () => {
  it('pads the sequence and includes the year', () => {
    expect(formatReference('CASE', 42, new Date('2026-05-01T00:00:00Z'))).toBe('CASE-2026-000042');
  });

  it('accepts bigint values returned by nextval()', () => {
    expect(formatReference('EVD', BigInt(7), new Date('2027-01-01T00:00:00Z'))).toBe('EVD-2027-000007');
  });
});
