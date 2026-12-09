-- CreateTable
CREATE TABLE "RecurringCost" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "vendorId" TEXT,
    "vendorName" TEXT,
    "categoryId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "systemId" TEXT,
    "assetId" TEXT,
    "amount" DECIMAL NOT NULL,
    "currency" TEXT NOT NULL,
    "fxRate" DECIMAL NOT NULL DEFAULT 1,
    "frequency" TEXT NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME,
    "nextRenewalDate" DATETIME NOT NULL,
    "noticeDays" INTEGER NOT NULL DEFAULT 60,
    "autoRenew" BOOLEAN NOT NULL DEFAULT false,
    "ownerUserId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "noticeSentFor" DATETIME,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "RecurringCost_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "RecurringCost_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CostCategory" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Expense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expenseDate" DATETIME NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "period" INTEGER NOT NULL,
    "vendorId" TEXT,
    "vendorName" TEXT,
    "invoiceNo" TEXT,
    "invoiceKey" TEXT,
    "poNo" TEXT,
    "description" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "budgetLineId" TEXT,
    "amountNet" DECIMAL NOT NULL,
    "vatAmount" DECIMAL NOT NULL DEFAULT 0,
    "whtAmount" DECIMAL NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "fxRate" DECIMAL NOT NULL DEFAULT 1,
    "amountBase" DECIMAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECORDED',
    "voidReason" TEXT,
    "ticketId" TEXT,
    "assetId" TEXT,
    "recurringCostId" TEXT,
    "sourceImportId" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Expense_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CostCategory" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_budgetLineId_fkey" FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_sourceImportId_fkey" FOREIGN KEY ("sourceImportId") REFERENCES "ExpenseImport" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_recurringCostId_fkey" FOREIGN KEY ("recurringCostId") REFERENCES "RecurringCost" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
INSERT INTO "new_Expense" ("amountBase", "amountNet", "assetId", "budgetLineId", "categoryId", "createdAt", "createdById", "currency", "departmentId", "description", "expenseDate", "fiscalYear", "fxRate", "id", "invoiceKey", "invoiceNo", "period", "poNo", "sourceImportId", "status", "ticketId", "updatedAt", "vatAmount", "vendorId", "vendorName", "voidReason", "whtAmount") SELECT "amountBase", "amountNet", "assetId", "budgetLineId", "categoryId", "createdAt", "createdById", "currency", "departmentId", "description", "expenseDate", "fiscalYear", "fxRate", "id", "invoiceKey", "invoiceNo", "period", "poNo", "sourceImportId", "status", "ticketId", "updatedAt", "vatAmount", "vendorId", "vendorName", "voidReason", "whtAmount" FROM "Expense";
DROP TABLE "Expense";
ALTER TABLE "new_Expense" RENAME TO "Expense";
CREATE INDEX "Expense_fiscalYear_period_idx" ON "Expense"("fiscalYear", "period");
CREATE INDEX "Expense_invoiceKey_idx" ON "Expense"("invoiceKey");
CREATE INDEX "Expense_categoryId_idx" ON "Expense"("categoryId");
CREATE INDEX "Expense_departmentId_idx" ON "Expense"("departmentId");
CREATE INDEX "Expense_budgetLineId_idx" ON "Expense"("budgetLineId");
CREATE INDEX "Expense_ticketId_idx" ON "Expense"("ticketId");
CREATE INDEX "Expense_assetId_idx" ON "Expense"("assetId");
CREATE INDEX "Expense_recurringCostId_expenseDate_idx" ON "Expense"("recurringCostId", "expenseDate");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "RecurringCost_status_nextRenewalDate_idx" ON "RecurringCost"("status", "nextRenewalDate");

-- CreateIndex
CREATE INDEX "RecurringCost_categoryId_idx" ON "RecurringCost"("categoryId");

-- CreateIndex
CREATE INDEX "RecurringCost_vendorId_idx" ON "RecurringCost"("vendorId");
