-- AlterTable
ALTER TABLE "CatalogItem" ADD COLUMN     "budgetCheck" TEXT NOT NULL DEFAULT 'OFF',
ADD COLUMN     "costCategoryId" TEXT,
ADD COLUMN     "defaultEstimatedCost" DECIMAL(65,30);

-- AlterTable
ALTER TABLE "ApprovalStep" ADD COLUMN     "condition" TEXT,
ADD COLUMN     "conditionAmount" DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Approval" ADD COLUMN     "budgetSnapshot" TEXT;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "budgetLineId" TEXT,
ADD COLUMN     "estimatedCost" DECIMAL(65,30),
ADD COLUMN     "overBudget" BOOLEAN;

-- CreateTable
CREATE TABLE "Commitment" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "amountBase" DECIMAL(65,30) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "releasedByExpenseId" TEXT,

    CONSTRAINT "Commitment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Commitment_ticketId_idx" ON "Commitment"("ticketId");

-- CreateIndex
CREATE INDEX "Commitment_budgetLineId_status_idx" ON "Commitment"("budgetLineId", "status");

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_budgetLineId_fkey" FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
