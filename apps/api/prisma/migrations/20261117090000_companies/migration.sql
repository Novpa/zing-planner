-- Companies: Orbit serves several companies, each seeing only its own data.
-- Everything that already exists belongs to the first company, gaynav.

-- CreateEnum
CREATE TYPE "CompanyStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "logoKey" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "features" TEXT[],
    "maxSeats" INTEGER,
    "status" "CompanyStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Company_slug_key" ON "Company"("slug");

-- The first company, with every feature on.
INSERT INTO "Company" ("id", "name", "slug", "timezone", "features", "updatedAt")
VALUES (
    'gaynav', 'gaynav', 'gaynav',
    COALESCE((SELECT "timezone" FROM "User" GROUP BY "timezone" ORDER BY count(*) DESC LIMIT 1), 'UTC'),
    ARRAY['chat', 'calls', 'notes', 'assistant', 'google', 'reports', 'time'],
    CURRENT_TIMESTAMP
);

-- Existing rows go to gaynav; new rows take the company of the request (set by the API).
ALTER TABLE "Call" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Call" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "CallRecording" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "CallRecording" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Channel" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Channel" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Event" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Event" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Folder" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Folder" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Message" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Message" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Note" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Note" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Notification" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Notification" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Project" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Project" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Reminder" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Reminder" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Space" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Space" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Task" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Task" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "Team" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "Team" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "TimeEntry" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "TimeEntry" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');
ALTER TABLE "User" ADD COLUMN "companyId" TEXT NOT NULL DEFAULT 'gaynav';
ALTER TABLE "User" ALTER COLUMN "companyId" SET DEFAULT current_setting('orbit.company_id');

-- AlterTable
ALTER TABLE "User" ADD COLUMN "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;

-- Channel names are unique per company now (each company has its own #general).
DROP INDEX "Channel_name_key";

-- CreateIndex
CREATE INDEX "Channel_companyId_idx" ON "Channel"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "Channel_companyId_name_key" ON "Channel"("companyId", "name");

-- CreateIndex
CREATE INDEX "Space_companyId_idx" ON "Space"("companyId");

-- CreateIndex
CREATE INDEX "User_companyId_idx" ON "User"("companyId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Space" ADD CONSTRAINT "Space_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Folder" ADD CONSTRAINT "Folder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Call" ADD CONSTRAINT "Call_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallRecording" ADD CONSTRAINT "CallRecording_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

