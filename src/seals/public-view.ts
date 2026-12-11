import { ChainVerification } from '../custody/custody-hash';

/**
 * What the PUBLIC verification page may see. Built from an explicit
 * allow-list: roles instead of names, no description, no location, no
 * notes, no ids. Anything not copied here never leaves the server.
 */
export interface PublicVerification {
  status: 'INTACT' | 'TAMPERED';
  evidence: { code: string; caseNumber: string; type: string; status: string; collectedAt: string };
  chain: ChainVerification & { length: number; headHash: string | null; lastEventAt: string | null };
  label: { issuedAt: string; chainLengthAtIssue: number; eventsSinceIssue: number; current: boolean };
  custody: {
    sequence: number;
    action: string;
    actorRole: string;
    fromRole: string | null;
    toRole: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    fileSha256: string | null;
    at: string;
    hash: string;
  }[];
  files: { sha256: string; mimeType: string; sizeBytes: number; attachedAt: string }[];
  verifiedAt: string;
}

export interface PublicViewInput {
  evidence: {
    evidenceCode: string;
    type: string;
    status: string;
    collectedAt: Date;
    case: { caseNumber: string };
  };
  seal: { issuedAt: Date; chainLength: number };
  events: {
    sequence: number;
    action: string;
    actor: { role: string };
    fromUserId: string | null;
    toUserId: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    fileSha256: string | null;
    createdAt: Date;
    hash: string;
  }[];
  files: { sha256: string; mimeType: string; sizeBytes: number; createdAt: Date }[];
  rolesById: Map<string, string>;
  chain: ChainVerification;
  now?: Date;
}

export function buildPublicView(input: PublicViewInput): PublicVerification {
  const { evidence, seal, events, files, rolesById, chain } = input;
  const last = events[events.length - 1];
  const role = (id: string | null) => (id ? (rolesById.get(id) ?? 'UNKNOWN') : null);

  return {
    status: chain.valid ? 'INTACT' : 'TAMPERED',
    evidence: {
      code: evidence.evidenceCode,
      caseNumber: evidence.case.caseNumber,
      type: evidence.type,
      status: evidence.status,
      collectedAt: evidence.collectedAt.toISOString(),
    },
    chain: {
      ...chain,
      length: events.length,
      headHash: last?.hash ?? null,
      lastEventAt: last?.createdAt.toISOString() ?? null,
    },
    label: {
      issuedAt: seal.issuedAt.toISOString(),
      chainLengthAtIssue: seal.chainLength,
      eventsSinceIssue: Math.max(0, events.length - seal.chainLength),
      current: events.length === seal.chainLength,
    },
    custody: events.map((e) => ({
      sequence: e.sequence,
      action: e.action,
      actorRole: e.actor.role,
      fromRole: role(e.fromUserId),
      toRole: role(e.toUserId),
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      fileSha256: e.fileSha256,
      at: e.createdAt.toISOString(),
      hash: e.hash,
    })),
    files: files.map((f) => ({
      sha256: f.sha256,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      attachedAt: f.createdAt.toISOString(),
    })),
    verifiedAt: (input.now ?? new Date()).toISOString(),
  };
}
