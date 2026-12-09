BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Department] ADD [costCentreCode] NVARCHAR(450);

-- AlterTable
ALTER TABLE [dbo].[Asset] ADD [vendorId] NVARCHAR(450);

-- CreateTable
CREATE TABLE [dbo].[CostCategory] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [code] NVARCHAR(450) NOT NULL,
    [spendType] NVARCHAR(450) NOT NULL,
    [glCode] NVARCHAR(450),
    [parentId] NVARCHAR(450),
    [sortOrder] INT NOT NULL CONSTRAINT [CostCategory_sortOrder_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [CostCategory_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CostCategory_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [CostCategory_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [CostCategory_code_key] UNIQUE NONCLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[Vendor] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [taxId] NVARCHAR(450),
    [branch] NVARCHAR(450),
    [contactName] NVARCHAR(450),
    [contactEmail] NVARCHAR(450),
    [contactPhone] NVARCHAR(450),
    [address] NVARCHAR(max),
    [notes] NVARCHAR(max),
    [isActive] BIT NOT NULL CONSTRAINT [Vendor_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Vendor_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Vendor_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CostCategory_parentId_idx] ON [dbo].[CostCategory]([parentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Vendor_taxId_idx] ON [dbo].[Vendor]([taxId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Asset_vendorId_idx] ON [dbo].[Asset]([vendorId]);

-- AddForeignKey
ALTER TABLE [dbo].[CostCategory] ADD CONSTRAINT [CostCategory_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[CostCategory]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
