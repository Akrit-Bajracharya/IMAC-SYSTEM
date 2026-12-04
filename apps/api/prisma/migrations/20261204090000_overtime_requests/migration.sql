-- CreateEnum
CREATE TYPE "OvertimeCompensation" AS ENUM ('paid', 'compensatory');

-- CreateEnum
CREATE TYPE "OvertimeRequestStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateTable
CREATE TABLE "OvertimeRequest" (
    "id" TEXT NOT NULL,
    "employeeProfileId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "hours" DECIMAL(4,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "compensation" "OvertimeCompensation" NOT NULL,
    "status" "OvertimeRequestStatus" NOT NULL DEFAULT 'pending',
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OvertimeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OvertimeRequest_employeeProfileId_workDate_idx" ON "OvertimeRequest"("employeeProfileId", "workDate");

-- CreateIndex
CREATE INDEX "OvertimeRequest_employeeProfileId_status_idx" ON "OvertimeRequest"("employeeProfileId", "status");

-- CreateIndex
CREATE INDEX "OvertimeRequest_status_createdAt_idx" ON "OvertimeRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "OvertimeRequest_decidedByUserId_idx" ON "OvertimeRequest"("decidedByUserId");

-- AddForeignKey
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_employeeProfileId_fkey" FOREIGN KEY ("employeeProfileId") REFERENCES "EmployeeProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
