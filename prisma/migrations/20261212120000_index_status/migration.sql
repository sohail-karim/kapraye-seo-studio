-- CreateTable
CREATE TABLE `IndexStatus` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop` VARCHAR(191) NOT NULL,
    `url` VARCHAR(512) NOT NULL,
    `resourceId` INTEGER NULL,
    `verdict` VARCHAR(32) NULL,
    `coverageState` VARCHAR(191) NULL,
    `indexingState` VARCHAR(64) NULL,
    `pageFetchState` VARCHAR(64) NULL,
    `robotsTxtState` VARCHAR(32) NULL,
    `googleCanonical` VARCHAR(512) NULL,
    `userCanonical` VARCHAR(512) NULL,
    `lastCrawlTime` DATETIME(3) NULL,
    `error` VARCHAR(512) NULL,
    `checkedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `IndexStatus_shop_coverageState_idx`(`shop`, `coverageState`),
    INDEX `IndexStatus_shop_checkedAt_idx`(`shop`, `checkedAt`),
    UNIQUE INDEX `IndexStatus_shop_url_key`(`shop`, `url`(191)),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

