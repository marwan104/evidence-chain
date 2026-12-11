# Evidence Chain

**Forensic evidence management API with a tamper-evident chain of custody, and QR labels a court can check from a phone.**
NestJS · TypeScript · PostgreSQL · Prisma · JWT · Docker · Jest · Vercel

**Live demo:** https://evidence-chain-seven.vercel.app · [Dashboard](https://evidence-chain-seven.vercel.app/app/) · [API docs](https://evidence-chain-seven.vercel.app/docs)

Every time a piece of evidence is collected, handed over, sent to the lab, examined or has a file attached, the change is recorded in a **custody log that cannot be edited without detection**. Each entry is hashed with SHA-256 together with the hash of the entry before it, so changing any past entry breaks the chain, and the API reports exactly where.

![The project page](docs/screenshots/project-page.png)

---

## What it does

| | |
|---|---|
| **Cases & evidence** | Field officers register cases and evidence items. Readable IDs like `CASE-2026-000001` / `EVD-2026-000001` come from PostgreSQL sequences. |
| **Chain of custody** | Every action is appended to a hash-chained log. `GET /evidence/:id/custody/verify` re-hashes the whole chain and reports the first broken link. |
| **Append-only at DB level** | A PostgreSQL trigger rejects `UPDATE` / `DELETE` on the custody table, even from SQL. |
| **File integrity** | Photos, scans and PDF reports are hashed (SHA-256) on upload. The hash goes into the chain. `verify` re-hashes the stored file later. |
| **Offline field sync** | Devices that recorded evidence without signal push a batch when they reconnect. Retries are safe: items are matched by a device-generated `clientId`. |
| **Roles** | `FIELD_OFFICER` collects, `EXAMINER` analyses, `ADMIN` manages. Only the current holder can transfer or move an item. |
| **Lifecycle rules** | A state machine: `COLLECTED → IN_TRANSIT → IN_LAB → EXAMINED → ARCHIVED`. You can't skip the lab, and you can't close a case with unfinished evidence. |
| **Court verification (QR)** | The holder prints a label with a QR code for the evidence bag. Scanning it opens a public page that re-hashes the chain on the spot, with no login. It shows roles and times, never names, notes or places. |
| **Dashboard** | A web UI (served by the same app) to try everything without Postman: cases, evidence, transfers, files, labels. |

![Chain of custody, verified](docs/screenshots/evidence-chain-intact.png)

![Tampering detected](docs/screenshots/evidence-chain-tampered.png)
*Someone with database access disabled the trigger and edited event 3. The verification finds it.*

<p>
  <img src="docs/screenshots/verify-intact.png" alt="The public QR page: chain intact" width="300">
  <img src="docs/screenshots/verify-tampered.png" alt="The public QR page: tampering found at event 3" width="300">
</p>

*The page a label's QR code opens, for an intact item and for the tampered one.*

---

## Quick start

### With Docker (recommended)

```bash
docker compose up --build
```

Open **http://localhost:3000** (project page), **http://localhost:3000/app/** (dashboard) and **http://localhost:3000/docs** (Swagger).
The database is migrated and demo data is loaded automatically on first start.

### Local development

Requirements: Node.js 22, PostgreSQL 14+.

```bash
npm install
cp .env.example .env          # then edit DATABASE_URL if needed
npx prisma migrate dev        # create tables, sequences and the trigger
npm run seed                  # demo users, cases and evidence
npm run start:dev
```

### Demo accounts

| Role | Email | Password |
|---|---|---|
| Field officer | `officer@evidence.local` | `Officer@1234` |
| Examiner | `examiner@evidence.local` | `Examiner@1234` |
| Admin | `admin@evidence.local` | `Admin@1234` |

---

## Design decisions

### 1. Tamper-evident custody log (hash chain)

```
event 1: hash1 = SHA256(fields1 + "000…000")
event 2: hash2 = SHA256(fields2 + hash1)
event 3: hash3 = SHA256(fields3 + hash2)
```

If someone edits event 2, `hash2` no longer matches its data. If they also recompute `hash2`, event 3 still points at the old one. If they delete an event, the sequence numbers have a gap. `verifyChain()` checks all three (`src/custody/custody-hash.ts`).

There are **two layers**. The trigger *prevents* edits through normal access. The hash chain *detects* edits by anyone who bypasses the trigger (for example, a database administrator).

### 2. Concurrency: locks

Two requests appending to the same item at the same moment could both read "last event = #5" and both write #6, which would fork the chain. Before appending, the transaction takes a row lock on the evidence (`SELECT … FOR UPDATE`, **pessimistic locking**), so the second request waits. `UNIQUE(evidenceId, sequence)` is a second safety net.

Transfers and status changes also use a conditional update (`WHERE currentHolderId = <what I read>`), which is an **optimistic check**. If someone changed the item between the read and the write, the request fails with `409` instead of overwriting their change.

> The e2e suite fires 8 uploads in parallel at one item. It first exposed a **deadlock**: the file insert took a shared lock on the evidence row (because of the foreign key) before the `FOR UPDATE`, so two transactions each held a shared lock while waiting for the other. The fix was to take the exclusive lock first. See the comment in `files.service.ts`.

### 3. Idempotent offline sync

Each item recorded on a device gets a UUID (`clientId`) when it is created there. A plain "check if it exists, then insert" is not enough, because two retries arriving together would both pass the check. The real guarantee is a `UNIQUE` constraint on `clientId`: the second insert fails, and the API returns the existing item (`200` instead of `201`). The test sends 5 identical requests in parallel and asserts that exactly one row exists.

### 4. File handling

- File type is detected from the **bytes (magic numbers)**, not the file name or the `Content-Type` header.
- Files are stored under random UUID names. The user's file name is never used as a path.
- Verification streams the stored file through SHA-256, so the file is never loaded fully into memory.
- All storage goes through `StorageService`, so moving to S3 / MinIO means changing one class.

### 5. Court verification with QR labels

A prosecutor or a judge holding the evidence bag should be able to check its history without an account. The current holder issues a **label**: a random 32-character token (24 random bytes, so it cannot be guessed) printed as a QR code. Scanning it opens `/verify/#<token>`.

- The token sits **after the `#`**, so the browser never sends it in a `Referer` header and it never reaches an access log. The page reads it with JavaScript and calls `GET /api/public/verify/:token`.
- Every scan **re-hashes the whole chain** on the server. Nothing is cached, so a record edited after the label was printed still shows as tampered.
- The public answer is built from an **allow-list** (`src/seals/public-view.ts`): roles instead of names, and no description, location, notes or internal IDs.
- Issuing and revoking a label are **custody events** themselves. A partial unique index allows only one active label per item. A lost label is revoked, and its QR then answers `410 Gone` ("revoked").
- If events were added after printing, the page says so. The label stores the chain length at the moment it was issued.
- Each scan is logged with a salted hash of the IP, never the IP itself. The endpoint is rate-limited to 30 checks per minute.
- The page can compare a file the viewer has against the recorded SHA-256 hashes. The file is hashed **in the browser** (`crypto.subtle`) and never uploaded.

### 6. Security

- **Secure by default:** the JWT guard is global, and public routes must be marked `@Public()`.
- Role-based access with a `@Roles()` decorator and guard. Ownership rules (current holder only) are enforced in the service.
- Login is rate-limited to **5 attempts per minute per IP** (`429`). The error message is the same for unknown emails and wrong passwords, so the endpoint can't be used to discover accounts.
- Passwords are hashed with bcrypt (cost 12). Password hashes are never selected in responses.
- `ValidationPipe` with `whitelist` + `forbidNonWhitelisted`: unknown fields are rejected.
- Helmet security headers and CSP (the landing page's two inline scripts are allowed by hash, not with `unsafe-inline`). The dashboard and the public page escape every server value before rendering it.

---

## API overview

Full interactive docs at `/docs`.

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/login` | public (rate-limited) |
| GET | `/api/auth/me` | any |
| POST | `/api/cases` | officer, admin |
| GET | `/api/cases?status=&search=&page=&limit=` | any |
| GET | `/api/cases/:id` | any |
| PATCH | `/api/cases/:id/status` | examiner, admin |
| POST | `/api/cases/:caseId/evidence` | officer, admin |
| GET | `/api/evidence?caseId=&status=&holder=me&search=` | any |
| GET | `/api/evidence/:id` | any |
| POST | `/api/evidence/:id/transfer` | current holder, admin |
| PATCH | `/api/evidence/:id/status` | current holder, admin (examiner to sign off) |
| POST | `/api/evidence/:id/files` | any (multipart) |
| GET | `/api/evidence/:id/files/:fileId/download` | any |
| POST | `/api/evidence/:id/files/:fileId/verify` | any |
| GET | `/api/evidence/:id/custody` | any |
| GET | `/api/evidence/:id/custody/verify` | any |
| POST | `/api/evidence/:id/seals` | current holder, admin (issues a label, revokes the old one) |
| GET | `/api/evidence/:id/seals` | any |
| POST | `/api/evidence/:id/seals/:sealId/revoke` | current holder, admin |
| GET | `/api/evidence/:id/label` | any (QR SVG and verify URL of the active label) |
| GET | `/api/evidence/:id/verifications` | any (recent public scans) |
| GET | `/api/public/verify/:token` | public (rate-limited) |
| POST | `/api/sync/evidence` | officer, admin |
| GET | `/api/stats` | any |
| GET | `/api/health` | public |

---

## Tests

```bash
npm test            # unit tests (hash chain, state machine, file signatures, public view)
npm run test:e2e    # end-to-end against a real PostgreSQL test database
npm run test:all    # both: 65 tests
```

The e2e tests use a separate database (`evidence_chain_test` by default, or `TEST_DATABASE_URL`) and refuse to run unless its name ends with `_test`. They cover authentication, role checks, idempotent creation under parallel retries, offline sync, file hashing and type checks, the state machine, chain integrity under 8 parallel writes, the append-only trigger, tamper detection, QR labels (issue, revoke, reissue, the public view's privacy, stale labels) and rate limiting.

---

## Project structure

```
src/
├── auth/            JWT login, Passport strategy
├── users/           user list / creation (admin)
├── cases/           cases + status rules
├── evidence/        evidence items, transfers, status state machine
├── custody/         hash-chained custody log, verification
├── files/           uploads, SHA-256, magic-number checks, storage
├── sync/            batch offline sync (idempotent)
├── seals/           QR verification labels and the public check
├── stats/ health/   dashboard numbers, health check
├── common/          guards, decorators, Prisma error filter, pagination
├── prisma/          PrismaService (one shared client)
└── database/seed.ts demo data, created through the real services
prisma/
├── schema.prisma
└── migrations/      includes the sequences and the append-only trigger
public/
├── index.html       project page (served at /)
├── app/             dashboard, plain HTML/CSS/JS (served at /app/)
└── verify/          the public page a label's QR code opens
test/                e2e tests
```

---

## Deploying to Vercel

The app runs on Vercel as one function (NestJS preset), with the files in `public/` served from the CDN.

1. Import the repository in Vercel. The project uses `npm ci` to install and `npm run vercel-build` to build, on Node 22.
2. **Storage → Neon (Postgres)**, connected to the project. It adds `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED`; migrations run on the unpooled one during the build (`scripts/vercel-build.sh`).
3. **Storage → Blob**, private, connected to the project. It adds `BLOB_READ_WRITE_TOKEN`, and evidence files go to Blob instead of the disk.
4. Environment variables: `JWT_SECRET` (32+ random characters), `MAX_UPLOAD_MB=4` (a function accepts bodies up to 4.5 MB), `SEED_DEMO_DATA=true` for the demo data on the first build, `DEMO_SEAL_TOKEN` to keep the landing page's QR working, and optionally `PUBLIC_BASE_URL` so labels always point at the production domain.

---

## What I would add for production

- Refresh tokens in httpOnly cookies instead of a token in session storage.
- Object storage with write-once retention (S3 Object Lock / MinIO) for evidence files.
- Redis-backed rate limiting so limits are shared across multiple API instances.
- Log **reads** too (who viewed or downloaded which evidence), not only changes.
- Per-user digital signatures on custody events, and periodic anchoring of chain heads to an external system.
- A scheduled job that verifies all chains and alerts on any break.
- Support for standard biometric formats (ANSI/NIST-ITL) for fingerprint records.

---

## Credits

Photographs on the project page are from Wikimedia Commons; their authors and licences are listed on [/credits.html](public/credits.html).

## License

MIT
