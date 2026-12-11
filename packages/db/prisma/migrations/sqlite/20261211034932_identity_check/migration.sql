-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "identityMethod" TEXT;
ALTER TABLE "Ticket" ADD COLUMN "identityVerifiedAt" DATETIME;
ALTER TABLE "Ticket" ADD COLUMN "identityVerifiedById" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Category" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "defaultTeamId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "identityCheckRequired" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "Category_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Category" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
INSERT INTO "new_Category" ("createdAt", "defaultTeamId", "deletedAt", "description", "icon", "id", "isActive", "name", "parentId", "sortOrder", "updatedAt") SELECT "createdAt", "defaultTeamId", "deletedAt", "description", "icon", "id", "isActive", "name", "parentId", "sortOrder", "updatedAt" FROM "Category";
DROP TABLE "Category";
ALTER TABLE "new_Category" RENAME TO "Category";
CREATE INDEX "Category_parentId_idx" ON "Category"("parentId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
