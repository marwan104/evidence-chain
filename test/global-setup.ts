import { execSync } from 'child_process';

const TEST_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/evidence_chain_test?schema=public';

// Apply migrations to the test database once before all e2e tests.
// Safety: the e2e tests delete data, so refuse to run against anything
// that is not clearly a test database.
export default function globalSetup() {
  const dbName = new URL(TEST_URL).pathname.slice(1);
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run e2e tests against "${dbName}" — the database name must end with _test`);
  }
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: TEST_URL }, stdio: 'ignore' });
}
