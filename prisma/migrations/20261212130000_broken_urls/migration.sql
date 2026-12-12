-- CreateTable
CREATE TABLE `BrokenUrl` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop` VARCHAR(191) NOT NULL,
    `path` VARCHAR(512) NOT NULL,
    `source` VARCHAR(16) NOT NULL,
    `title` VARCHAR(512) NULL,
    `clicks` INTEGER NOT NULL DEFAULT 0,
    `impressions` INTEGER NOT NULL DEFAULT 0,
    `httpStatus` INTEGER NULL,
    `suggestions` JSON NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    `target` VARCHAR(512) NULL,
    `foundAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BrokenUrl_shop_status_idx`(`shop`, `status`),
    UNIQUE INDEX `BrokenUrl_shop_path_key`(`shop`, `path`(191)),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

