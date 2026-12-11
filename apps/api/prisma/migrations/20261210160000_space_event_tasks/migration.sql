-- Space calendar blocks are tasks, shown on the personal calendars of everyone in the space (or chosen people).

-- AlterTable
ALTER TABLE "SpaceEvent" ADD COLUMN     "attendeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "everyone" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taskId" TEXT;

-- CreateIndex
CREATE INDEX "SpaceEvent_taskId_idx" ON "SpaceEvent"("taskId");

-- AddForeignKey
ALTER TABLE "SpaceEvent" ADD CONSTRAINT "SpaceEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

