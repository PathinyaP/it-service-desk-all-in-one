BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[BudgetPlan] (
    [id] NVARCHAR(450) NOT NULL,
    [fiscalYear] INT NOT NULL,
    [version] INT NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [BudgetPlan_status_df] DEFAULT 'DRAFT',
    [notes] NVARCHAR(max),
    [createdById] NVARCHAR(450),
    [approvedById] NVARCHAR(450),
    [approvedAt] DATETIME2,
    [lockedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [BudgetPlan_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [BudgetPlan_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BudgetPlan_fiscalYear_version_key] UNIQUE NONCLUSTERED ([fiscalYear],[version])
);

-- CreateTable
CREATE TABLE [dbo].[BudgetLine] (
    [id] NVARCHAR(450) NOT NULL,
    [planId] NVARCHAR(450) NOT NULL,
    [categoryId] NVARCHAR(450) NOT NULL,
    [departmentId] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(450),
    [annualAmount] DECIMAL(32,16) NOT NULL,
    [ownerUserId] NVARCHAR(450),
    [systemId] NVARCHAR(450),
    [notes] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [BudgetLine_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [BudgetLine_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[BudgetLinePeriod] (
    [id] NVARCHAR(450) NOT NULL,
    [lineId] NVARCHAR(450) NOT NULL,
    [period] INT NOT NULL,
    [amount] DECIMAL(32,16) NOT NULL,
    CONSTRAINT [BudgetLinePeriod_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BudgetLinePeriod_lineId_period_key] UNIQUE NONCLUSTERED ([lineId],[period])
);

-- CreateTable
CREATE TABLE [dbo].[BudgetTransfer] (
    [id] NVARCHAR(450) NOT NULL,
    [planId] NVARCHAR(450) NOT NULL,
    [fromLineId] NVARCHAR(450) NOT NULL,
    [toLineId] NVARCHAR(450) NOT NULL,
    [period] INT NOT NULL,
    [amount] DECIMAL(32,16) NOT NULL,
    [reason] NVARCHAR(max),
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [BudgetTransfer_status_df] DEFAULT 'PENDING',
    [requestedById] NVARCHAR(450),
    [approvedById] NVARCHAR(450),
    [approvedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [BudgetTransfer_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [BudgetTransfer_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BudgetLine_planId_idx] ON [dbo].[BudgetLine]([planId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BudgetLine_categoryId_idx] ON [dbo].[BudgetLine]([categoryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BudgetLine_departmentId_idx] ON [dbo].[BudgetLine]([departmentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BudgetTransfer_planId_idx] ON [dbo].[BudgetTransfer]([planId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BudgetTransfer_fromLineId_idx] ON [dbo].[BudgetTransfer]([fromLineId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BudgetTransfer_toLineId_idx] ON [dbo].[BudgetTransfer]([toLineId]);

-- AddForeignKey
ALTER TABLE [dbo].[BudgetLine] ADD CONSTRAINT [BudgetLine_planId_fkey] FOREIGN KEY ([planId]) REFERENCES [dbo].[BudgetPlan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BudgetLine] ADD CONSTRAINT [BudgetLine_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[CostCategory]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BudgetLinePeriod] ADD CONSTRAINT [BudgetLinePeriod_lineId_fkey] FOREIGN KEY ([lineId]) REFERENCES [dbo].[BudgetLine]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BudgetTransfer] ADD CONSTRAINT [BudgetTransfer_planId_fkey] FOREIGN KEY ([planId]) REFERENCES [dbo].[BudgetPlan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BudgetTransfer] ADD CONSTRAINT [BudgetTransfer_fromLineId_fkey] FOREIGN KEY ([fromLineId]) REFERENCES [dbo].[BudgetLine]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BudgetTransfer] ADD CONSTRAINT [BudgetTransfer_toLineId_fkey] FOREIGN KEY ([toLineId]) REFERENCES [dbo].[BudgetLine]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
