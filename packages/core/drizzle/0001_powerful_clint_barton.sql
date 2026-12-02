ALTER TABLE `core_jobs` ADD `parent_job_id` text;--> statement-breakpoint
ALTER TABLE `core_jobs` ADD `parent_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `core_jobs_parent_key_uq` ON `core_jobs` (`parent_job_id`,`parent_key`);