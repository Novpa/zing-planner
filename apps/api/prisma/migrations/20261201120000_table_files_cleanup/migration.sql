-- Files removed from every cell are deleted from storage 30 days later; this records when that started.

-- AlterTable
ALTER TABLE "DataFile" ADD COLUMN "detachedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "DataFile_detachedAt_idx" ON "DataFile"("detachedAt");
