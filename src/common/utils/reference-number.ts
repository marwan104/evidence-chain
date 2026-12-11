/**
 * Formats a sequence value as a human-readable reference, e.g.
 * formatReference('CASE', 42, new Date('2026-05-01')) -> 'CASE-2026-000042'
 */
export function formatReference(prefix: string, sequenceValue: number | bigint, date = new Date()): string {
  return `${prefix}-${date.getUTCFullYear()}-${String(sequenceValue).padStart(6, '0')}`;
}
