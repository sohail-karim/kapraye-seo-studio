-- CreateTable
CREATE TABLE `TrackedKeyword` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop` VARCHAR(191) NOT NULL,
    `keyword` VARCHAR(191) NOT NULL,
    `country` VARCHAR(3) NOT NULL DEFAULT '',
    `topPage` VARCHAR(512) NULL,
    `syncedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TrackedKeyword_shop_keyword_country_key`(`shop`, `keyword`, `country`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `KeywordRank` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `keywordId` INTEGER NOT NULL,
    `date` DATE NOT NULL,
    `position` DOUBLE NOT NULL,
    `clicks` INTEGER NOT NULL,
    `impressions` INTEGER NOT NULL,

    UNIQUE INDEX `KeywordRank_keywordId_date_key`(`keywordId`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `KeywordRank` ADD CONSTRAINT `KeywordRank_keywordId_fkey` FOREIGN KEY (`keywordId`) REFERENCES `TrackedKeyword`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

