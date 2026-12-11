import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { rm } from 'fs/promises';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';

// A real (tiny) PNG: 1x1 pixel.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Evidence Chain API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const token: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const as = (who: string) => ({ Authorization: `Bearer ${token[who]}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    // Start from an empty test database (global-setup checks it is a *_test database).
    await prisma.$executeRawUnsafe('TRUNCATE verification_logs, evidence_seals, custody_events, evidence_files, evidence, cases, users CASCADE');

    const users = [
      ['officer', 'FIELD_OFFICER'],
      ['examiner', 'EXAMINER'],
      ['admin', 'ADMIN'],
    ] as const;
    for (const [name, role] of users) {
      const u = await prisma.user.create({
        data: { name, email: `${name}@test.local`, role, passwordHash: await bcrypt.hash('Password@123', 4) },
      });
      ids[name] = u.id;
      const res = await http.post('/api/auth/login').send({ email: `${name}@test.local`, password: 'Password@123' });
      token[name] = res.body.accessToken;
    }
  });

  afterAll(async () => {
    await app.close();
    await rm('./uploads-test', { recursive: true, force: true });
  });

  describe('auth & access control', () => {
    it('health check is public', async () => {
      const res = await request(app.getHttpServer()).get('/api/health').expect(200);
      expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
    });

    it('rejects requests without a token', async () => {
      await request(app.getHttpServer()).get('/api/cases').expect(401);
    });

    it('rejects a wrong password with a generic message', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'officer@test.local', password: 'wrong-password' })
        .expect(401);
      expect(res.body.message).toBe('Invalid email or password');
    });

    it('never returns password hashes', async () => {
      const res = await request(app.getHttpServer()).get('/api/users').set(as('officer')).expect(200);
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    });

    it('examiners cannot register cases (403)', async () => {
      await request(app.getHttpServer()).post('/api/cases').set(as('examiner')).send({ title: 'Not allowed' }).expect(403);
    });

    it('rejects unknown fields in the body', async () => {
      await request(app.getHttpServer())
        .post('/api/cases')
        .set(as('officer'))
        .send({ title: 'Valid title', isAdmin: true })
        .expect(400);
    });
  });

  describe('cases & evidence', () => {
    it('officer registers a case with a sequential case number', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/cases')
        .set(as('officer'))
        .send({ title: 'Burglary test case', location: 'Nasr City' })
        .expect(201);
      expect(res.body.caseNumber).toMatch(/^CASE-\d{4}-\d{6}$/);
      ids.case = res.body.id;
    });

    it('creating evidence starts its chain of custody', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/cases/${ids.case}/evidence`)
        .set(as('officer'))
        .send({ type: 'FINGERPRINT', description: 'Print on door handle' })
        .expect(201);
      expect(res.body.evidenceCode).toMatch(/^EVD-\d{4}-\d{6}$/);
      expect(res.body.currentHolderId).toBe(ids.officer);
      ids.evidence = res.body.id;

      const chain = await request(app.getHttpServer()).get(`/api/evidence/${ids.evidence}/custody`).set(as('officer'));
      expect(chain.body).toHaveLength(1);
      expect(chain.body[0]).toMatchObject({ sequence: 1, action: 'COLLECTED', prevHash: '0'.repeat(64) });
    });

    it('same clientId twice -> 201 then 200 with the same item (idempotent)', async () => {
      const clientId = randomUUID();
      const body = { type: 'PHOTO', description: 'Shoe print', clientId };
      const first = await request(app.getHttpServer()).post(`/api/cases/${ids.case}/evidence`).set(as('officer')).send(body).expect(201);
      const second = await request(app.getHttpServer()).post(`/api/cases/${ids.case}/evidence`).set(as('officer')).send(body).expect(200);
      expect(second.body.id).toBe(first.body.id);
    });

    it('5 parallel retries with the same clientId create exactly one item', async () => {
      const clientId = randomUUID();
      const body = { type: 'WEAPON', description: 'Crowbar', clientId };
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(app.getHttpServer()).post(`/api/cases/${ids.case}/evidence`).set(as('officer')).send(body),
        ),
      );
      const statuses = responses.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 200)).toHaveLength(4);
      expect(new Set(responses.map((r) => r.body.id)).size).toBe(1);
      expect(await prisma.evidence.count({ where: { clientId } })).toBe(1);
    });

    it('rejects collectedAt in the future', async () => {
      await request(app.getHttpServer())
        .post(`/api/cases/${ids.case}/evidence`)
        .set(as('officer'))
        .send({ type: 'OTHER', description: 'From the future', collectedAt: '2999-01-01T00:00:00Z' })
        .expect(400);
    });
  });

  describe('offline sync', () => {
    it('reports created / duplicate / failed per item and is safe to resend', async () => {
      const a = randomUUID();
      const b = randomUUID();
      const batch = {
        deviceId: 'tablet-07',
        items: [
          { clientId: a, caseId: ids.case, type: 'DOCUMENT', description: 'Receipt found on floor', collectedAt: new Date().toISOString() },
          { clientId: b, caseId: randomUUID(), type: 'OTHER', description: 'Case does not exist' },
        ],
      };
      const first = await request(app.getHttpServer()).post('/api/sync/evidence').set(as('officer')).send(batch).expect(200);
      expect(first.body.summary).toEqual({ total: 2, created: 1, duplicate: 0, failed: 1 });

      // Connection dropped, device sends the same batch again.
      const second = await request(app.getHttpServer()).post('/api/sync/evidence').set(as('officer')).send(batch).expect(200);
      expect(second.body.summary).toEqual({ total: 2, created: 0, duplicate: 1, failed: 1 });
      expect(second.body.results[0].evidenceCode).toBe(first.body.results[0].evidenceCode);
    });
  });

  describe('files', () => {
    it('stores the SHA-256 of the upload and records it in the chain', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/evidence/${ids.evidence}/files`)
        .set(as('officer'))
        .attach('file', PNG, 'print.png')
        .expect(201);
      const expected = require('crypto').createHash('sha256').update(PNG).digest('hex');
      expect(res.body.sha256).toBe(expected);
      expect(res.body.mimeType).toBe('image/png');
      ids.file = res.body.id;

      const verify = await request(app.getHttpServer())
        .post(`/api/evidence/${ids.evidence}/files/${ids.file}/verify`)
        .set(as('examiner'))
        .expect(200);
      expect(verify.body.intact).toBe(true);
    });

    it('rejects a text file renamed to .png (checks bytes, not the name)', async () => {
      await request(app.getHttpServer())
        .post(`/api/evidence/${ids.evidence}/files`)
        .set(as('officer'))
        .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'photo.png', contentType: 'image/png' })
        .expect(400);
    });

    it('downloads the original bytes', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/evidence/${ids.evidence}/files/${ids.file}/download`)
        .set(as('examiner'))
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(Buffer.compare(res.body, PNG)).toBe(0);
    });
  });

  describe('custody rules', () => {
    it('only the current holder can transfer', async () => {
      await request(app.getHttpServer())
        .post(`/api/evidence/${ids.evidence}/transfer`)
        .set(as('examiner'))
        .send({ toUserId: ids.examiner })
        .expect(403);
    });

    it('holder transfers to the examiner', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/evidence/${ids.evidence}/transfer`)
        .set(as('officer'))
        .send({ toUserId: ids.examiner, notes: 'Sealed bag #1' })
        .expect(201);
      expect(res.body.currentHolderId).toBe(ids.examiner);
    });

    it('cannot skip the lab (COLLECTED -> EXAMINED is invalid)', async () => {
      await request(app.getHttpServer())
        .patch(`/api/evidence/${ids.evidence}/status`)
        .set(as('examiner'))
        .send({ status: 'EXAMINED' })
        .expect(400);
    });

    it('cannot close a case while evidence is unfinished', async () => {
      await request(app.getHttpServer())
        .patch(`/api/cases/${ids.case}/status`)
        .set(as('admin'))
        .send({ status: 'CLOSED' })
        .expect(400);
    });

    it('parallel writes keep the chain linear and valid (row lock)', async () => {
      // 8 uploads at the same time, each appends a custody event.
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          request(app.getHttpServer())
            .post(`/api/evidence/${ids.evidence}/files`)
            .set(as('examiner'))
            .attach('file', Buffer.concat([PNG, Buffer.from([i])]), `photo-${i}.png`)
            .expect(201),
        ),
      );
      const events = await prisma.custodyEvent.findMany({ where: { evidenceId: ids.evidence }, orderBy: { sequence: 'asc' } });
      expect(events.map((e) => e.sequence)).toEqual(events.map((_, i) => i + 1)); // 1..n, no gaps, no duplicates

      const verify = await request(app.getHttpServer()).get(`/api/evidence/${ids.evidence}/custody/verify`).set(as('admin')).expect(200);
      expect(verify.body).toMatchObject({ valid: true, eventsChecked: events.length });
    });
  });

  describe('QR verification labels', () => {
    let token1 = '';
    let token2 = '';
    const tokenFrom = (url: string) => url.split('#')[1];

    it('only the current holder (or an admin) can issue a label', async () => {
      await request(app.getHttpServer()).post(`/api/evidence/${ids.evidence}/seals`).set(as('officer')).expect(403);
    });

    it('issues a label with a QR code and records it in the chain', async () => {
      const res = await request(app.getHttpServer()).post(`/api/evidence/${ids.evidence}/seals`).set(as('examiner')).expect(201);
      expect(res.body.qrSvg).toContain('<svg');
      expect(res.body.verifyUrl).toMatch(/\/verify\/#[A-Za-z0-9_-]{32}$/);
      token1 = tokenFrom(res.body.verifyUrl);

      const last = await prisma.custodyEvent.findFirst({ where: { evidenceId: ids.evidence }, orderBy: { sequence: 'desc' } });
      expect(last!.action).toBe('SEAL_ISSUED');
      expect(res.body.chainLength).toBe(last!.sequence);
    });

    it('the public check works without login and leaks no personal data', async () => {
      const res = await request(app.getHttpServer()).get(`/api/public/verify/${token1}`).expect(200);
      expect(res.body.status).toBe('INTACT');
      expect(res.body.label.current).toBe(true);
      expect(res.headers['cache-control']).toBe('no-store');

      const body = JSON.stringify(res.body);
      expect(body).not.toContain('@test.local'); // emails
      expect(body).not.toMatch(/"name"/); // names
      expect(body).not.toContain('Print on door handle'); // description
      expect(body).not.toContain('Sealed bag #1'); // custody notes
      expect(body).not.toContain(ids.examiner); // user ids
      expect(body).not.toContain(ids.evidence); // internal evidence id
    });

    it('an older printout is flagged once the chain has grown', async () => {
      await request(app.getHttpServer())
        .patch(`/api/evidence/${ids.evidence}/status`)
        .set(as('examiner'))
        .send({ status: 'IN_TRANSIT' })
        .expect(200);
      const res = await request(app.getHttpServer()).get(`/api/public/verify/${token1}`).expect(200);
      expect(res.body.label).toMatchObject({ current: false, eventsSinceIssue: 1 });
    });

    it('issuing a new label revokes the old one (410) and both steps are in the chain', async () => {
      const res = await request(app.getHttpServer()).post(`/api/evidence/${ids.evidence}/seals`).set(as('examiner')).expect(201);
      token2 = tokenFrom(res.body.verifyUrl);

      const old = await request(app.getHttpServer()).get(`/api/public/verify/${token1}`).expect(410);
      expect(old.body.status).toBe('REVOKED');
      await request(app.getHttpServer()).get(`/api/public/verify/${token2}`).expect(200);

      const lastTwo = await prisma.custodyEvent.findMany({
        where: { evidenceId: ids.evidence },
        orderBy: { sequence: 'desc' },
        take: 2,
      });
      expect(lastTwo.map((e) => e.action)).toEqual(['SEAL_ISSUED', 'SEAL_REVOKED']);
      expect(await prisma.evidenceSeal.count({ where: { evidenceId: ids.evidence, revokedAt: null } })).toBe(1);
    });

    it('the database itself allows only one active label per item', async () => {
      await expect(
        prisma.evidenceSeal.create({
          data: { evidenceId: ids.evidence, token: 'x'.repeat(32), issuedById: ids.admin, chainLength: 1, chainHead: '0'.repeat(64) },
        }),
      ).rejects.toThrow();
    });

    it('unknown and malformed tokens return 404', async () => {
      await request(app.getHttpServer()).get(`/api/public/verify/${'A'.repeat(32)}`).expect(404);
      await request(app.getHttpServer()).get('/api/public/verify/not-a-token').expect(404);
    });

    it('every scan is logged for the holder', async () => {
      const res = await request(app.getHttpServer()).get(`/api/evidence/${ids.evidence}/verifications`).set(as('examiner')).expect(200);
      expect(res.body.length).toBeGreaterThanOrEqual(4);
      expect(res.body.map((v: { result: string }) => v.result)).toEqual(expect.arrayContaining(['INTACT', 'REVOKED']));
    });

    it('a lost label can be revoked', async () => {
      const seals = await request(app.getHttpServer()).get(`/api/evidence/${ids.evidence}/seals`).set(as('examiner')).expect(200);
      const active = seals.body.find((s: { revokedAt: string | null }) => !s.revokedAt);
      await request(app.getHttpServer())
        .post(`/api/evidence/${ids.evidence}/seals/${active.id}/revoke`)
        .set(as('examiner'))
        .send({ reason: 'Label lost in transit' })
        .expect(200);
      await request(app.getHttpServer()).get(`/api/public/verify/${token2}`).expect(410);
    });
  });

  describe('tamper evidence', () => {
    it('the database refuses to UPDATE custody events', async () => {
      await expect(
        prisma.$executeRawUnsafe(`UPDATE custody_events SET notes = 'x' WHERE "evidenceId" = '${ids.evidence}'`),
      ).rejects.toThrow(/append-only/);
    });

    it('detects history edited by someone who bypassed the trigger', async () => {
      await prisma.$executeRawUnsafe('ALTER TABLE custody_events DISABLE TRIGGER custody_events_append_only');
      await prisma.$executeRawUnsafe(
        `UPDATE custody_events SET notes = 'Handed to an unknown person' WHERE "evidenceId" = '${ids.evidence}' AND sequence = 3`,
      );
      await prisma.$executeRawUnsafe('ALTER TABLE custody_events ENABLE TRIGGER custody_events_append_only');

      const res = await request(app.getHttpServer()).get(`/api/evidence/${ids.evidence}/custody/verify`).set(as('admin')).expect(200);
      expect(res.body).toMatchObject({ valid: false, brokenAtSequence: 3 });
    });

    it('the public QR check reports the tampering too', async () => {
      const issued = await request(app.getHttpServer()).post(`/api/evidence/${ids.evidence}/seals`).set(as('examiner')).expect(201);
      const token = issued.body.verifyUrl.split('#')[1];
      const res = await request(app.getHttpServer()).get(`/api/public/verify/${token}`).expect(200);
      expect(res.body).toMatchObject({ status: 'TAMPERED', chain: { valid: false, brokenAtSequence: 3 } });
    });
  });

  describe('rate limiting', () => {
    it('blocks brute-force login attempts with 429', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) {
        const res = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email: 'admin@test.local', password: `guess-${i}` });
        statuses.push(res.status);
      }
      expect(statuses).toContain(429);
    });

    it('limits public verification lookups (anti-scraping)', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 32; i++) {
        const res = await request(app.getHttpServer()).get(`/api/public/verify/${'B'.repeat(32)}`);
        statuses.push(res.status);
      }
      expect(statuses).toContain(429);
    });
  });
});
