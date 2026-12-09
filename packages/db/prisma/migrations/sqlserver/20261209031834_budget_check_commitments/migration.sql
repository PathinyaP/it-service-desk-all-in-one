BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[CatalogItem] ADD [budgetCheck] NVARCHAR(450) NOT NULL CONSTRAINT [CatalogItem_budgetCheck_df] DEFAULT 'OFF',
[costCategoryId] NVARCHAR(450),
[defaultEstimatedCost] DECIMAL(32,16);

-- AlterTable
ALTER TABLE [dbo].[ApprovalStep] ADD [condition] NVARCHAR(450),
[conditionAmount] DECIMAL(32,16);

-- AlterTable
ALTER TABLE [dbo].[Approval] ADD [budgetSnapshot] NVARCHAR(max);

-- AlterTable
ALTER TABLE [dbo].[Ticket] ADD [budgetLineId] NVARCHAR(450),
[estimatedCost] DECIMAL(32,16),
[overBudget] BIT;

-- CreateTable
CREATE TABLE [dbo].[Commitment] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [budgetLineId] NVARCHAR(450) NOT NULL,
    [amountBase] DECIMAL(32,16) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [Commitment_status_df] DEFAULT 'OPEN',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Commitment_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [closedAt] DATETIME2,
    [closedById] NVARCHAR(450),
    [releasedByExpenseId] NVARCHAR(450),
    CONSTRAINT [Commitment_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Commitment_ticketId_idx] ON [dbo].[Commitment]([ticketId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Commitment_budgetLineId_status_idx] ON [dbo].[Commitment]([budgetLineId], [status]);

-- AddForeignKey
ALTER TABLE [dbo].[Commitment] ADD CONSTRAINT [Commitment_budgetLineId_fkey] FOREIGN KEY ([budgetLineId]) REFERENCES [dbo].[BudgetLine]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
