-- Donor research: one setup per company, and its weekly runs.

-- CreateTable
CREATE TABLE "DonorResearch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT current_setting('orbit.company_id'::text),
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "spaceId" TEXT NOT NULL,
    "profileNoteId" TEXT NOT NULL,
    "extraNoteIds" TEXT[],
    "strategyNoteId" TEXT,
    "tableId" TEXT NOT NULL,
    "columnIds" JSONB NOT NULL,
    "orgTypes" TEXT[],
    "regions" TEXT[],
    "focus" TEXT NOT NULL DEFAULT '',
    "grantSize" TEXT NOT NULL DEFAULT '',
    "weeklyLimit" INTEGER NOT NULL DEFAULT 15,
    "weekday" INTEGER NOT NULL DEFAULT 0,
    "hour" INTEGER NOT NULL DEFAULT 7,
    "runAsId" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DonorResearch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DonorResearchRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT current_setting('orbit.company_id'::text),
    "status" TEXT NOT NULL DEFAULT 'running',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "added" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "error" TEXT,
    "rows" JSONB NOT NULL DEFAULT '[]',
    "strategyNoteId" TEXT,
    "baseText" TEXT,
    "proposalMarkdown" TEXT,
    "proposalSummary" TEXT,
    "decision" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "DonorResearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DonorResearch_companyId_key" ON "DonorResearch"("companyId");

-- CreateIndex
CREATE INDEX "DonorResearchRun_companyId_startedAt_idx" ON "DonorResearchRun"("companyId", "startedAt");

-- AddForeignKey
ALTER TABLE "DonorResearch" ADD CONSTRAINT "DonorResearch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DonorResearch" ADD CONSTRAINT "DonorResearch_runAsId_fkey" FOREIGN KEY ("runAsId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DonorResearchRun" ADD CONSTRAINT "DonorResearchRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DonorResearchRun" ADD CONSTRAINT "DonorResearchRun_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

