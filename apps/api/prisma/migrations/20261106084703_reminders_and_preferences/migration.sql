-- CreateEnum
CREATE TYPE "ReminderKind" AS ENUM ('EVENT_START', 'TASK_DUE');

-- AlterTable
ALTER TABLE "Reminder" DROP COLUMN "channel",
DROP COLUMN "targetType",
ADD COLUMN     "kind" "ReminderKind" NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "dailyDigest" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "emailNotifications" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastDigestOn" TEXT,
ADD COLUMN     "reminderLeadMin" INTEGER NOT NULL DEFAULT 15;

-- DropEnum
DROP TYPE "ReminderChannel";

-- DropEnum
DROP TYPE "ReminderTarget";

-- CreateIndex
CREATE UNIQUE INDEX "Reminder_userId_kind_targetId_key" ON "Reminder"("userId", "kind", "targetId");

