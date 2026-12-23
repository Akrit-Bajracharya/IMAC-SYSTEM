-- AlterTable
ALTER TABLE "User" ADD COLUMN     "photoMimeType" TEXT,
ADD COLUMN     "photoStoredName" TEXT,
ADD COLUMN     "photoUpdatedAt" TIMESTAMP(3);
