-- AlterTable
ALTER TABLE "CalendarAccount" ADD COLUMN     "driveError" TEXT,
ADD COLUMN     "driveNotes" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "driveRootId" TEXT,
ADD COLUMN     "driveSyncedAt" TIMESTAMP(3),
ADD COLUMN     "scopes" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "DriveNoteFile" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "hash" TEXT NOT NULL DEFAULT '',
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriveNoteFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DriveNoteFile_accountId_kind_refId_key" ON "DriveNoteFile"("accountId", "kind", "refId");

-- AddForeignKey
ALTER TABLE "DriveNoteFile" ADD CONSTRAINT "DriveNoteFile_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "CalendarAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

