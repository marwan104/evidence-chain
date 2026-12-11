#!/bin/sh
set -e

# 1. Bring the database schema up to date (safe to run on every start).
npx prisma migrate deploy

# 2. Optional demo data — only inserted when the database is empty.
if [ "$SEED_DEMO_DATA" = "true" ]; then
  node dist/database/seed.js
fi

# 3. Start the API + dashboard.
exec node dist/main.js
