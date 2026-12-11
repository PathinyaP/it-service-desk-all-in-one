BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Category] ADD [identityCheckRequired] BIT NOT NULL CONSTRAINT [Category_identityCheckRequired_df] DEFAULT 0;

-- AlterTable
ALTER TABLE [dbo].[Ticket] ADD [identityMethod] NVARCHAR(450),
[identityVerifiedAt] DATETIME2,
[identityVerifiedById] NVARCHAR(450);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
