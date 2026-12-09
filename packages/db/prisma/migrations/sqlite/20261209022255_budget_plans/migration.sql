-- CreateTable
CREATE TABLE "BudgetPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fiscalYear" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "lockedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME
);

-- CreateTable
CREATE TABLE "BudgetLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "description" TEXT,
    "annualAmount" DECIMAL NOT NULL,
    "ownerUserId" TEXT,
    "systemId" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "BudgetLine_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BudgetPlan" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "BudgetLine_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CostCategory" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "BudgetLinePeriod" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "lineId" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "amount" DECIMAL NOT NULL,
    CONSTRAINT "BudgetLinePeriod_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "BudgetLine" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "BudgetTransfer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "fromLineId" TEXT NOT NULL,
    "toLineId" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "amount" DECIMAL NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BudgetTransfer_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BudgetPlan" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "BudgetTransfer_fromLineId_fkey" FOREIGN KEY ("fromLineId") REFERENCES "BudgetLine" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "BudgetTransfer_toLineId_fkey" FOREIGN KEY ("toLineId") REFERENCES "BudgetLine" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateIndex
CREATE UNIQUE INDEX "BudgetPlan_fiscalYear_version_key" ON "BudgetPlan"("fiscalYear", "version");

-- CreateIndex
CREATE INDEX "BudgetLine_planId_idx" ON "BudgetLine"("planId");

-- CreateIndex
CREATE INDEX "BudgetLine_categoryId_idx" ON "BudgetLine"("categoryId");

-- CreateIndex
CREATE INDEX "BudgetLine_departmentId_idx" ON "BudgetLine"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "BudgetLinePeriod_lineId_period_key" ON "BudgetLinePeriod"("lineId", "period");

-- CreateIndex
CREATE INDEX "BudgetTransfer_planId_idx" ON "BudgetTransfer"("planId");

-- CreateIndex
CREATE INDEX "BudgetTransfer_fromLineId_idx" ON "BudgetTransfer"("fromLineId");

-- CreateIndex
CREATE INDEX "BudgetTransfer_toLineId_idx" ON "BudgetTransfer"("toLineId");
