-- CreateTable
CREATE TABLE `PageSpeed` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop` VARCHAR(191) NOT NULL,
    `url` VARCHAR(512) NOT NULL,
    `label` VARCHAR(255) NULL,
    `strategy` VARCHAR(8) NOT NULL,
    `score` INTEGER NULL,
    `prevScore` INTEGER NULL,
    `lcpMs` INTEGER NULL,
    `cls` DOUBLE NULL,
    `tbtMs` INTEGER NULL,
    `fcpMs` INTEGER NULL,
    `fieldCategory` VARCHAR(16) NULL,
    `fieldLcpMs` INTEGER NULL,
    `fieldInpMs` INTEGER NULL,
    `fieldCls` DOUBLE NULL,
    `opportunities` JSON NULL,
    `error` VARCHAR(512) NULL,
    `checkedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `PageSpeed_shop_url_strategy_key`(`shop`, `url`(191), `strategy`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

