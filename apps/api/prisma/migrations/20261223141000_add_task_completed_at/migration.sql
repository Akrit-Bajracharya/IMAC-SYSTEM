-- AlterTable
ALTER TABLE "Task" ADD COLUMN "completedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Task_assigneeUserId_status_completedAt_idx" ON "Task"("assigneeUserId", "status", "completedAt");
