-- AlterTable
ALTER TABLE "ApprovalStep" ADD COLUMN "condition" TEXT;
ALTER TABLE "ApprovalStep" ADD COLUMN "conditionAmount" DECIMAL;

-- AlterTable
ALTER TABLE "Approval" ADD COLUMN "budgetSnapshot" TEXT;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "budgetLineId" TEXT;
ALTER TABLE "Ticket" ADD COLUMN "estimatedCost" DECIMAL;
ALTER TABLE "Ticket" ADD COLUMN "overBudget" BOOLEAN;

-- CreateTable
CREATE TABLE "Commitment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ticketId" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "amountBase" DECIMAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    "closedById" TEXT,
    "releasedByExpenseId" TEXT,
    CONSTRAINT "Commitment_budgetLineId_fkey" FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CatalogItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceId" TEXT,
    "categoryId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "ticketType" TEXT NOT NULL DEFAULT 'SERVICE_REQUEST',
    "formSchema" TEXT,
    "approvalChainId" TEXT,
    "defaultTeamId" TEXT,
    "costCategoryId" TEXT,
    "defaultEstimatedCost" DECIMAL,
    "budgetCheck" TEXT NOT NULL DEFAULT 'OFF',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "CatalogItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "CatalogItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "CatalogItem_approvalChainId_fkey" FOREIGN KEY ("approvalChainId") REFERENCES "ApprovalChain" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
INSERT INTO "new_CatalogItem" ("approvalChainId", "categoryId", "createdAt", "defaultTeamId", "deletedAt", "description", "formSchema", "icon", "id", "isActive", "name", "serviceId", "sortOrder", "ticketType", "updatedAt") SELECT "approvalChainId", "categoryId", "createdAt", "defaultTeamId", "deletedAt", "description", "formSchema", "icon", "id", "isActive", "name", "serviceId", "sortOrder", "ticketType", "updatedAt" FROM "CatalogItem";
DROP TABLE "CatalogItem";
ALTER TABLE "new_CatalogItem" RENAME TO "CatalogItem";
CREATE INDEX "CatalogItem_serviceId_idx" ON "CatalogItem"("serviceId");
CREATE INDEX "CatalogItem_categoryId_idx" ON "CatalogItem"("categoryId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Commitment_ticketId_idx" ON "Commitment"("ticketId");

-- CreateIndex
CREATE INDEX "Commitment_budgetLineId_status_idx" ON "Commitment"("budgetLineId", "status");
