-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SlaPolicy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "conditions" TEXT NOT NULL,
    "escalations" TEXT NOT NULL DEFAULT '{}',
    "calendarId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "SlaPolicy_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "BusinessCalendar" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
INSERT INTO "new_SlaPolicy" ("calendarId", "conditions", "createdAt", "deletedAt", "id", "isActive", "name", "sortOrder", "updatedAt") SELECT "calendarId", "conditions", "createdAt", "deletedAt", "id", "isActive", "name", "sortOrder", "updatedAt" FROM "SlaPolicy";
DROP TABLE "SlaPolicy";
ALTER TABLE "new_SlaPolicy" RENAME TO "SlaPolicy";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
