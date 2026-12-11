import { buildPublicView, PublicViewInput } from './public-view';

const OFFICER = '11111111-1111-1111-1111-111111111111';
const EXAMINER = '22222222-2222-2222-2222-222222222222';

function input(overrides: Partial<PublicViewInput> = {}): PublicViewInput {
  return {
    evidence: {
      evidenceCode: 'EVD-2026-000001',
      type: 'FINGERPRINT',
      status: 'IN_LAB',
      collectedAt: new Date('2026-12-01T10:00:00Z'),
      case: { caseNumber: 'CASE-2026-000001' },
    },
    seal: { issuedAt: new Date('2026-12-02T09:00:00Z'), chainLength: 2 },
    events: [
      {
        sequence: 1, action: 'COLLECTED', actor: { role: 'FIELD_OFFICER' }, fromUserId: null, toUserId: OFFICER,
        fromStatus: null, toStatus: 'COLLECTED', fileSha256: null, createdAt: new Date('2026-12-01T10:00:00Z'), hash: 'a'.repeat(64),
      },
      {
        sequence: 2, action: 'TRANSFERRED', actor: { role: 'FIELD_OFFICER' }, fromUserId: OFFICER, toUserId: EXAMINER,
        fromStatus: null, toStatus: null, fileSha256: null, createdAt: new Date('2026-12-01T12:00:00Z'), hash: 'b'.repeat(64),
      },
    ],
    files: [{ sha256: 'c'.repeat(64), mimeType: 'image/png', sizeBytes: 773, createdAt: new Date('2026-12-01T10:05:00Z') }],
    rolesById: new Map([
      [OFFICER, 'FIELD_OFFICER'],
      [EXAMINER, 'EXAMINER'],
    ]),
    chain: { valid: true, eventsChecked: 2 },
    now: new Date('2026-12-03T00:00:00Z'),
    ...overrides,
  };
}

describe('buildPublicView', () => {
  it('shows roles, never user ids', () => {
    const view = buildPublicView(input());
    expect(view.custody[1]).toMatchObject({ fromRole: 'FIELD_OFFICER', toRole: 'EXAMINER' });
    const json = JSON.stringify(view);
    expect(json).not.toContain(OFFICER);
    expect(json).not.toContain(EXAMINER);
  });

  it('marks a label current while the chain has not grown since printing', () => {
    expect(buildPublicView(input()).label).toMatchObject({ current: true, eventsSinceIssue: 0 });
  });

  it('marks a label outdated once new events were added', () => {
    const view = buildPublicView(input({ seal: { issuedAt: new Date(), chainLength: 1 } }));
    expect(view.label).toMatchObject({ current: false, eventsSinceIssue: 1 });
  });

  it('reports TAMPERED with the broken event when the chain is invalid', () => {
    const view = buildPublicView(input({ chain: { valid: false, eventsChecked: 2, brokenAtSequence: 2, reason: 'x' } }));
    expect(view.status).toBe('TAMPERED');
    expect(view.chain.brokenAtSequence).toBe(2);
  });

  it('exposes file hashes so a court can compare a copy it received', () => {
    expect(buildPublicView(input()).files[0].sha256).toBe('c'.repeat(64));
  });
});
