-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'FIELD_OFFICER', 'EXAMINER');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'UNDER_EXAMINATION', 'CLOSED');

-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('FINGERPRINT', 'PHOTO', 'DOCUMENT', 'WEAPON', 'BIOLOGICAL', 'DIGITAL', 'OTHER');

-- CreateEnum
CREATE TYPE "EvidenceStatus" AS ENUM ('COLLECTED', 'IN_TRANSIT', 'IN_LAB', 'EXAMINED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CustodyAction" AS ENUM ('COLLECTED', 'FILE_ATTACHED', 'TRANSFERRED', 'STATUS_CHANGED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cases" (
    "id" UUID NOT NULL,
    "caseNumber" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "status" "CaseStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" UUID NOT NULL,
    "evidenceCode" TEXT NOT NULL,
    "clientId" UUID,
    "caseId" UUID NOT NULL,
    "type" "EvidenceType" NOT NULL,
    "description" TEXT NOT NULL,
    "location" TEXT,
    "collectedAt" TIMESTAMP(3) NOT NULL,
    "status" "EvidenceStatus" NOT NULL DEFAULT 'COLLECTED',
    "collectedById" UUID NOT NULL,
    "currentHolderId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_files" (
    "id" UUID NOT NULL,
    "evidenceId" UUID NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "storageKey" TEXT NOT NULL,
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custody_events" (
    "id" UUID NOT NULL,
    "evidenceId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "action" "CustodyAction" NOT NULL,
    "actorId" UUID NOT NULL,
    "fromUserId" UUID,
    "toUserId" UUID,
    "fromStatus" "EvidenceStatus",
    "toStatus" "EvidenceStatus",
    "fileSha256" CHAR(64),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "prevHash" CHAR(64) NOT NULL,
    "hash" CHAR(64) NOT NULL,

    CONSTRAINT "custody_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "cases_caseNumber_key" ON "cases"("caseNumber");

-- CreateIndex
CREATE INDEX "cases_status_idx" ON "cases"("status");

-- CreateIndex
CREATE INDEX "cases_createdAt_idx" ON "cases"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_evidenceCode_key" ON "evidence"("evidenceCode");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_clientId_key" ON "evidence"("clientId");

-- CreateIndex
CREATE INDEX "evidence_caseId_idx" ON "evidence"("caseId");

-- CreateIndex
CREATE INDEX "evidence_status_idx" ON "evidence"("status");

-- CreateIndex
CREATE INDEX "evidence_currentHolderId_idx" ON "evidence"("currentHolderId");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_files_storageKey_key" ON "evidence_files"("storageKey");

-- CreateIndex
CREATE INDEX "evidence_files_evidenceId_idx" ON "evidence_files"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "custody_events_hash_key" ON "custody_events"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "custody_events_evidenceId_sequence_key" ON "custody_events"("evidenceId", "sequence");

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_collectedById_fkey" FOREIGN KEY ("collectedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_currentHolderId_fkey" FOREIGN KEY ("currentHolderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_files" ADD CONSTRAINT "evidence_files_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_files" ADD CONSTRAINT "evidence_files_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custody_events" ADD CONSTRAINT "custody_events_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custody_events" ADD CONSTRAINT "custody_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written additions (Prisma cannot express these in schema.prisma)
-- ---------------------------------------------------------------------------

-- Sequences for human-readable numbers. nextval() is atomic, so two
-- concurrent requests can never receive the same number.
CREATE SEQUENCE "case_number_seq" START 1;
CREATE SEQUENCE "evidence_code_seq" START 1;

-- Chain of custody is append-only: block UPDATE and DELETE at the database
-- level, so not even a bug in the application can rewrite history.
CREATE OR REPLACE FUNCTION prevent_custody_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'custody_events is append-only (% is not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER custody_events_append_only
  BEFORE UPDATE OR DELETE ON "custody_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_custody_mutation();
