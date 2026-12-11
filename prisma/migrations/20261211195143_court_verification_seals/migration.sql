-- CreateEnum
CREATE TYPE "VerificationResult" AS ENUM ('INTACT', 'TAMPERED', 'REVOKED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CustodyAction" ADD VALUE 'SEAL_ISSUED';
ALTER TYPE "CustodyAction" ADD VALUE 'SEAL_REVOKED';

-- CreateTable
CREATE TABLE "evidence_seals" (
    "id" UUID NOT NULL,
    "evidenceId" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "issuedById" UUID NOT NULL,
    "chainLength" INTEGER NOT NULL,
    "chainHead" CHAR(64) NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,

    CONSTRAINT "evidence_seals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_logs" (
    "id" UUID NOT NULL,
    "sealId" UUID NOT NULL,
    "result" "VerificationResult" NOT NULL,
    "ipHash" CHAR(64),
    "userAgent" TEXT,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "evidence_seals_token_key" ON "evidence_seals"("token");

-- CreateIndex
CREATE INDEX "evidence_seals_evidenceId_idx" ON "evidence_seals"("evidenceId");

-- CreateIndex
CREATE INDEX "verification_logs_sealId_verifiedAt_idx" ON "verification_logs"("sealId", "verifiedAt");

-- AddForeignKey
ALTER TABLE "evidence_seals" ADD CONSTRAINT "evidence_seals_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_seals" ADD CONSTRAINT "evidence_seals_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_logs" ADD CONSTRAINT "verification_logs_sealId_fkey" FOREIGN KEY ("sealId") REFERENCES "evidence_seals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: at most ONE active (not revoked) seal per evidence item.
-- A partial unique index enforces it in the database itself.
CREATE UNIQUE INDEX "evidence_seals_one_active_per_evidence"
  ON "evidence_seals" ("evidenceId") WHERE "revokedAt" IS NULL;
