BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Expense] ADD [recurringCostId] NVARCHAR(450);

-- CreateTable
CREATE TABLE [dbo].[RecurringCost] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [vendorId] NVARCHAR(450),
    [vendorName] NVARCHAR(450),
    [categoryId] NVARCHAR(450) NOT NULL,
    [departmentId] NVARCHAR(450) NOT NULL,
    [systemId] NVARCHAR(450),
    [assetId] NVARCHAR(450),
    [amount] DECIMAL(32,16) NOT NULL,
    [currency] NVARCHAR(450) NOT NULL,
    [fxRate] DECIMAL(32,16) NOT NULL CONSTRAINT [RecurringCost_fxRate_df] DEFAULT 1,
    [frequency] NVARCHAR(450) NOT NULL,
    [startDate] DATETIME2 NOT NULL,
    [endDate] DATETIME2,
    [nextRenewalDate] DATETIME2 NOT NULL,
    [noticeDays] INT NOT NULL CONSTRAINT [RecurringCost_noticeDays_df] DEFAULT 60,
    [autoRenew] BIT NOT NULL CONSTRAINT [RecurringCost_autoRenew_df] DEFAULT 0,
    [ownerUserId] NVARCHAR(450),
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [RecurringCost_status_df] DEFAULT 'ACTIVE',
    [noticeSentFor] DATETIME2,
    [notes] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [RecurringCost_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [RecurringCost_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RecurringCost_status_nextRenewalDate_idx] ON [dbo].[RecurringCost]([status], [nextRenewalDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RecurringCost_categoryId_idx] ON [dbo].[RecurringCost]([categoryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RecurringCost_vendorId_idx] ON [dbo].[RecurringCost]([vendorId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_recurringCostId_expenseDate_idx] ON [dbo].[Expense]([recurringCostId], [expenseDate]);

-- AddForeignKey
ALTER TABLE [dbo].[Expense] ADD CONSTRAINT [Expense_recurringCostId_fkey] FOREIGN KEY ([recurringCostId]) REFERENCES [dbo].[RecurringCost]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RecurringCost] ADD CONSTRAINT [RecurringCost_vendorId_fkey] FOREIGN KEY ([vendorId]) REFERENCES [dbo].[Vendor]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RecurringCost] ADD CONSTRAINT [RecurringCost_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[CostCategory]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
