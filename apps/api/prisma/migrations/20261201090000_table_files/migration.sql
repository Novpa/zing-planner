-- Files in table cells (stored in Cloudflare R2), and the "files" feature switched on for existing companies.

-- CreateTable
CREATE TABLE "DataFile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT current_setting('orbit.company_id'::text),
    "tableId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DataFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DataFile_key_key" ON "DataFile"("key");

-- CreateIndex
CREATE INDEX "DataFile_tableId_status_idx" ON "DataFile"("tableId", "status");

-- CreateIndex
CREATE INDEX "DataFile_status_createdAt_idx" ON "DataFile"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "DataFile" ADD CONSTRAINT "DataFile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataFile" ADD CONSTRAINT "DataFile_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "DataTable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "Company" SET "features" = array_append("features", 'files') WHERE NOT ('files' = ANY("features"));
