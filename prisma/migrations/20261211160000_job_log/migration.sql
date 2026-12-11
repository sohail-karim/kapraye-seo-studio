-- Activity log shown in the job progress panel.
ALTER TABLE `Job` ADD COLUMN `log` JSON NULL;
