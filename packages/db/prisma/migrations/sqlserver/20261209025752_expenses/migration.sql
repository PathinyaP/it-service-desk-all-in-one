BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[Expense] (
    [id] NVARCHAR(450) NOT NULL,
    [expenseDate] DATETIME2 NOT NULL,
    [fiscalYear] INT NOT NULL,
    [period] INT NOT NULL,
    [vendorId] NVARCHAR(450),
    [vendorName] NVARCHAR(450),
    [invoiceNo] NVARCHAR(450),
    [invoiceKey] NVARCHAR(450),
    [poNo] NVARCHAR(450),
    [description] NVARCHAR(450) NOT NULL,
    [categoryId] NVARCHAR(450) NOT NULL,
    [departmentId] NVARCHAR(450) NOT NULL,
    [budgetLineId] NVARCHAR(450),
    [amountNet] DECIMAL(32,16) NOT NULL,
    [vatAmount] DECIMAL(32,16) NOT NULL CONSTRAINT [Expense_vatAmount_df] DEFAULT 0,
    [whtAmount] DECIMAL(32,16) NOT NULL CONSTRAINT [Expense_whtAmount_df] DEFAULT 0,
    [currency] NVARCHAR(450) NOT NULL,
    [fxRate] DECIMAL(32,16) NOT NULL CONSTRAINT [Expense_fxRate_df] DEFAULT 1,
    [amountBase] DECIMAL(32,16) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [Expense_status_df] DEFAULT 'RECORDED',
    [voidReason] NVARCHAR(max),
    [ticketId] NVARCHAR(450),
    [assetId] NVARCHAR(450),
    [sourceImportId] NVARCHAR(450),
    [createdById] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Expense_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Expense_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ExpenseImport] (
    [id] NVARCHAR(450) NOT NULL,
    [fileName] NVARCHAR(450),
    [mapping] NVARCHAR(max) NOT NULL,
    [rowCount] INT NOT NULL,
    [createdCount] INT NOT NULL,
    [skippedCount] INT NOT NULL,
    [importedById] NVARCHAR(450),
    [importedAt] DATETIME2 NOT NULL CONSTRAINT [ExpenseImport_importedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ExpenseImport_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_fiscalYear_period_idx] ON [dbo].[Expense]([fiscalYear], [period]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_invoiceKey_idx] ON [dbo].[Expense]([invoiceKey]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_categoryId_idx] ON [dbo].[Expense]([categoryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_departmentId_idx] ON [dbo].[Expense]([departmentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_budgetLineId_idx] ON [dbo].[Expense]([budgetLineId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_ticketId_idx] ON [dbo].[Expense]([ticketId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Expense_assetId_idx] ON [dbo].[Expense]([assetId]);

-- AddForeignKey
ALTER TABLE [dbo].[Expense] ADD CONSTRAINT [Expense_vendorId_fkey] FOREIGN KEY ([vendorId]) REFERENCES [dbo].[Vendor]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Expense] ADD CONSTRAINT [Expense_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[CostCategory]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Expense] ADD CONSTRAINT [Expense_budgetLineId_fkey] FOREIGN KEY ([budgetLineId]) REFERENCES [dbo].[BudgetLine]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Expense] ADD CONSTRAINT [Expense_sourceImportId_fkey] FOREIGN KEY ([sourceImportId]) REFERENCES [dbo].[ExpenseImport]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
