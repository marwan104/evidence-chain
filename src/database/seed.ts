/**
 * Demo data. Runs through the real services (not raw inserts), so every
 * custody chain in the seed is built — and hashed — exactly like in
 * production.
 *
 *   npm run seed            -> seeds only if the database is empty
 *   npm run seed -- --reset -> wipes everything and seeds again
 */
import { NestFactory } from '@nestjs/core';
import { EvidenceType, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { rm } from 'fs/promises';
import { resolve } from 'path';
import { deflateSync } from 'zlib';
import { AppModule } from '../app.module';
import { CasesService } from '../cases/cases.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { EvidenceService } from '../evidence/evidence.service';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { SealsService } from '../seals/seals.service';

export const DEMO_USERS = [
  { name: 'Dina Mostafa', email: 'admin@evidence.local', password: 'Admin@1234', role: Role.ADMIN },
  { name: 'Lt. Karim Adel', email: 'officer@evidence.local', password: 'Officer@1234', role: Role.FIELD_OFFICER },
  { name: 'Lt. Youssef Nabil', email: 'officer2@evidence.local', password: 'Officer@1234', role: Role.FIELD_OFFICER },
  { name: 'Dr. Hany Samir', email: 'examiner@evidence.local', password: 'Examiner@1234', role: Role.EXAMINER },
];

async function main() {
  const reset = process.argv.includes('--reset');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const prisma = app.get(PrismaService);

  if (reset) {
    // TRUNCATE does not fire the append-only UPDATE/DELETE trigger.
    await prisma.$executeRawUnsafe(
      'TRUNCATE verification_logs, evidence_seals, custody_events, evidence_files, evidence, cases, users RESTART IDENTITY CASCADE',
    );
    await prisma.$executeRawUnsafe('ALTER SEQUENCE case_number_seq RESTART WITH 1');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE evidence_code_seq RESTART WITH 1');
    await rm(resolve(process.env.UPLOAD_DIR ?? './uploads'), { recursive: true, force: true });
    console.log('Database reset.');
  } else if ((await prisma.user.count()) > 0) {
    console.log('Database already has data — skipping seed (use --reset to start over).');
    await app.close();
    return;
  }

  const users: Record<string, AuthUser> = {};
  for (const u of DEMO_USERS) {
    const created = await prisma.user.create({
      data: { name: u.name, email: u.email, role: u.role, passwordHash: await bcrypt.hash(u.password, 12) },
    });
    users[u.email.split('@')[0]] = { id: created.id, email: created.email, name: created.name, role: created.role };
  }
  const { admin, officer, officer2, examiner } = users;

  const cases = app.get(CasesService);
  const evidence = app.get(EvidenceService);
  const files = app.get(FilesService);
  const seals = app.get(SealsService);
  const baseUrl = process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000';

  // Case 1: a full journey — collected, photographed, sent to the lab, examined.
  const burglary = await cases.create(
    {
      title: 'Burglary — pharmacy on Abbas El-Akkad St.',
      description: 'Forced entry through the rear door between 02:00 and 04:00. Cash register and controlled medicines missing.',
      location: 'Nasr City, Cairo',
    },
    officer,
  );
  const print = await create(evidence, burglary.id, officer, EvidenceType.FINGERPRINT, 'Latent fingerprint lifted from the rear door handle', 'Rear door, exterior handle', 26);
  await files.upload(print.id, fakeImage('door-handle-print.png', 0x2b), officer);
  await evidence.transfer(print.id, { toUserId: examiner.id, notes: 'Sealed bag #A-112 handed to the fingerprint lab' }, officer);
  await evidence.changeStatus(print.id, { status: 'IN_TRANSIT', notes: 'Courier to central lab' }, examiner);
  await evidence.changeStatus(print.id, { status: 'IN_LAB', notes: 'Received at lab reception, seal intact' }, examiner);
  await evidence.changeStatus(print.id, { status: 'EXAMINED', notes: 'Comparison complete — 12 matching minutiae with suspect record' }, examiner);
  await seals.issue(print.id, examiner, baseUrl, process.env.DEMO_SEAL_TOKEN); // QR label for the court file

  const shoe = await create(evidence, burglary.id, officer, EvidenceType.PHOTO, 'Shoe print in dust near the cash register', 'Behind the counter', 25);
  await files.upload(shoe.id, fakeImage('shoe-print.png', 0x55), officer);
  await evidence.transfer(shoe.id, { toUserId: examiner.id, notes: 'Photo set sent for footwear comparison' }, officer);
  await evidence.changeStatus(shoe.id, { status: 'IN_TRANSIT' }, examiner);

  await create(evidence, burglary.id, officer, EvidenceType.WEAPON, 'Crowbar found 20m from the scene', 'Street drain, Abbas El-Akkad St.', 24);

  // Case 2: just opened, collected offline by a second officer.
  const theft = await cases.create(
    { title: 'Vehicle theft — Heliopolis', description: 'Car reported stolen from a residential garage.', location: 'Heliopolis, Cairo' },
    officer2,
  );
  await create(evidence, theft.id, officer2, EvidenceType.FINGERPRINT, 'Partial print on the driver-side window', 'Garage, bay 3', 3);
  await create(evidence, theft.id, officer2, EvidenceType.DIGITAL, 'CCTV export from the garage camera (USB drive)', 'Garage security room', 2);

  // Case 3: finished and archived.
  const fraud = await cases.create(
    { title: 'Forged signature on a lease contract', description: 'Questioned document examination requested by the prosecution.', location: 'Dokki, Giza' },
    officer,
  );
  const contract = await create(evidence, fraud.id, officer, EvidenceType.DOCUMENT, 'Original lease contract with disputed signature', 'Submitted by the plaintiff', 40);
  await evidence.transfer(contract.id, { toUserId: examiner.id, notes: 'Hand delivered to the documents lab' }, officer);
  await evidence.changeStatus(contract.id, { status: 'IN_TRANSIT' }, examiner);
  await evidence.changeStatus(contract.id, { status: 'IN_LAB' }, examiner);
  await evidence.changeStatus(contract.id, { status: 'EXAMINED', notes: 'Signature does not match the reference samples' }, examiner);
  await evidence.changeStatus(contract.id, { status: 'ARCHIVED', notes: 'Report submitted to the prosecution' }, examiner);
  await seals.issue(contract.id, examiner, baseUrl);
  await cases.updateStatus(fraud.id, { status: 'CLOSED' });
  await cases.updateStatus(burglary.id, { status: 'UNDER_EXAMINATION' });

  console.log(`Seeded ${DEMO_USERS.length} users, 3 cases, 6 evidence items. Admin id: ${admin.id}`);
  console.table(DEMO_USERS.map(({ email, password, role }) => ({ email, password, role })));
  await app.close();
}

async function create(
  service: EvidenceService,
  caseId: string,
  user: AuthUser,
  type: EvidenceType,
  description: string,
  location: string,
  hoursAgo: number,
) {
  const { evidence } = await service.create(
    caseId,
    { type, description, location, collectedAt: new Date(Date.now() - hoursAgo * 3600_000).toISOString() },
    user,
  );
  return evidence;
}

/** Generates a small grayscale PNG with a ridge-like pattern, so demo uploads are real images. */
function fakeImage(name: string, seed: number): Express.Multer.File {
  const size = 96;
  const raw = Buffer.alloc((size + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const dx = x - size / 2;
      const dy = y - size / 2;
      const ridge = Math.sin(Math.sqrt(dx * dx + dy * dy) * 0.9 + (seed % 7)) > 0 ? 60 : 210;
      raw[y * (size + 1) + 1 + x] = ridge;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return { originalname: name, mimetype: 'image/png', size: png.length, buffer: png } as Express.Multer.File;
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
