-- Repeating calendar blocks: a series and its blocks (real events, made ahead).

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "seriesId" TEXT,
ADD COLUMN     "seriesStartAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "EventSeries" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT current_setting('orbit.company_id'::text),
    "ownerId" TEXT NOT NULL,
    "repeat" JSONB NOT NULL,
    "firstStartAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "taskId" TEXT,
    "durationMin" INTEGER NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "generatedUntil" TIMESTAMP(3) NOT NULL,
    "untilAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventSeries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventSeries_companyId_generatedUntil_idx" ON "EventSeries"("companyId", "generatedUntil");

-- CreateIndex
CREATE INDEX "Event_seriesId_seriesStartAt_idx" ON "Event"("seriesId", "seriesStartAt");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "EventSeries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventSeries" ADD CONSTRAINT "EventSeries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventSeries" ADD CONSTRAINT "EventSeries_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
