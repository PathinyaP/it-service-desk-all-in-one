-- CreateTable
CREATE TABLE "Expense" (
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
    "sourceImportId" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Expense_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CostCategory" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_budgetLineId_fkey" FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "Expense_sourceImportId_fkey" FOREIGN KEY ("sourceImportId") REFERENCES "ExpenseImport" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "ExpenseImport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fileName" TEXT,
    "mapping" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "createdCount" INTEGER NOT NULL,
    "skippedCount" INTEGER NOT NULL,
    "importedById" TEXT,
    "importedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "Expense_fiscalYear_period_idx" ON "Expense"("fiscalYear", "period");

-- CreateIndex
CREATE INDEX "Expense_invoiceKey_idx" ON "Expense"("invoiceKey");

-- CreateIndex
CREATE INDEX "Expense_categoryId_idx" ON "Expense"("categoryId");

-- CreateIndex
CREATE INDEX "Expense_departmentId_idx" ON "Expense"("departmentId");

-- CreateIndex
CREATE INDEX "Expense_budgetLineId_idx" ON "Expense"("budgetLineId");

-- CreateIndex
CREATE INDEX "Expense_ticketId_idx" ON "Expense"("ticketId");

-- CreateIndex
CREATE INDEX "Expense_assetId_idx" ON "Expense"("assetId");
