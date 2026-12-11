#!/bin/sh
# Build step on Vercel (set as the project's build command: npm run vercel-build).
set -e

npx prisma generate

# Migrations need a direct connection, not the pooler: Neon provides
# DATABASE_URL_UNPOOLED next to the pooled DATABASE_URL.
DATABASE_URL="${DATABASE_URL_UNPOOLED:-$DATABASE_URL}" npx prisma migrate deploy

npx nest build

# Demo data, only inserted when the database is empty.
if [ "$SEED_DEMO_DATA" = "true" ]; then
  node dist/database/seed.js
fi
