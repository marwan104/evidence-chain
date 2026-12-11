// Runs before each e2e test file: point the app at a separate test database.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/evidence_chain_test?schema=public';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-tests';
process.env.UPLOAD_DIR = './uploads-test';
