-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "logDismissedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "TimeEntry_eventId_idx" ON "TimeEntry"("eventId");
