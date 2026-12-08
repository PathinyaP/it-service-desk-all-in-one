-- CreateTable
CREATE TABLE "KbArticleTag" (
    "articleId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    PRIMARY KEY ("articleId", "tagId"),
    CONSTRAINT "KbArticleTag_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "KbArticle" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "KbArticleTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateIndex
CREATE INDEX "KbArticleTag_tagId_idx" ON "KbArticleTag"("tagId");
