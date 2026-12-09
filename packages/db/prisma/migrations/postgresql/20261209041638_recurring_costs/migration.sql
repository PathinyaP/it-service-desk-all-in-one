-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "recurringCostId" TEXT;

-- CreateTable
CREATE TABLE "RecurringCost" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vendorId" TEXT,
    "vendorName" TEXT,
    "categoryId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "systemId" TEXT,
    "assetId" TEXT,
    "amount" DECIMAL(65,30) NOT NULL,
    "currency" TEXT NOT NULL,
    "fxRate" DECIMAL(65,30) NOT NULL DEFAULT 1,
    "frequency" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "nextRenewalDate" TIMESTAMP(3) NOT NULL,
    "noticeDays" INTEGER NOT NULL DEFAULT 60,
    "autoRenew" BOOLEAN NOT NULL DEFAULT false,
    "ownerUserId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "noticeSentFor" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "RecurringCost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecurringCost_status_nextRenewalDate_idx" ON "RecurringCost"("status", "nextRenewalDate");

-- CreateIndex
CREATE INDEX "RecurringCost_categoryId_idx" ON "RecurringCost"("categoryId");

-- CreateIndex
CREATE INDEX "RecurringCost_vendorId_idx" ON "RecurringCost"("vendorId");

-- CreateIndex
CREATE INDEX "Expense_recurringCostId_expenseDate_idx" ON "Expense"("recurringCostId", "expenseDate");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_recurringCostId_fkey" FOREIGN KEY ("recurringCostId") REFERENCES "RecurringCost"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RecurringCost" ADD CONSTRAINT "RecurringCost_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RecurringCost" ADD CONSTRAINT "RecurringCost_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CostCategory"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
