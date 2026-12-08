-- CreateTable
CREATE TABLE "KbArticleTag" (
    "articleId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    CONSTRAINT "KbArticleTag_pkey" PRIMARY KEY ("articleId","tagId")
);

-- CreateIndex
CREATE INDEX "KbArticleTag_tagId_idx" ON "KbArticleTag"("tagId");

-- AddForeignKey
ALTER TABLE "KbArticleTag" ADD CONSTRAINT "KbArticleTag_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "KbArticle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "KbArticleTag" ADD CONSTRAINT "KbArticleTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
