BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[KbArticleTag] (
    [articleId] NVARCHAR(450) NOT NULL,
    [tagId] NVARCHAR(450) NOT NULL,
    CONSTRAINT [KbArticleTag_pkey] PRIMARY KEY CLUSTERED ([articleId],[tagId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [KbArticleTag_tagId_idx] ON [dbo].[KbArticleTag]([tagId]);

-- AddForeignKey
ALTER TABLE [dbo].[KbArticleTag] ADD CONSTRAINT [KbArticleTag_articleId_fkey] FOREIGN KEY ([articleId]) REFERENCES [dbo].[KbArticle]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[KbArticleTag] ADD CONSTRAINT [KbArticleTag_tagId_fkey] FOREIGN KEY ([tagId]) REFERENCES [dbo].[Tag]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
