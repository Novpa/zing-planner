-- Table history: every change, who made it, and what was there before.

-- CreateTable
CREATE TABLE "DataChange" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT current_setting('orbit.company_id'::text),
    "tableId" TEXT NOT NULL,
    "rowId" TEXT,
    "columnId" TEXT,
    "kind" TEXT NOT NULL,
    "userId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DataChange_tableId_updatedAt_idx" ON "DataChange"("tableId", "updatedAt");

-- CreateIndex
CREATE INDEX "DataChange_tableId_rowId_updatedAt_idx" ON "DataChange"("tableId", "rowId", "updatedAt");

-- AddForeignKey
ALTER TABLE "DataChange" ADD CONSTRAINT "DataChange_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataChange" ADD CONSTRAINT "DataChange_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "DataTable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

