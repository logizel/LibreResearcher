CREATE TABLE `wr_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`format` text NOT NULL,
	`folder` text NOT NULL,
	`files` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wr_final_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`ok` integer NOT NULL,
	`results` text NOT NULL,
	`manuscript_hash` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wr_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`reviewer` text NOT NULL,
	`is_area_chair` integer NOT NULL,
	`summary` text NOT NULL,
	`points` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `wr_reviews_job_idx` ON `wr_reviews` (`job_id`);--> statement-breakpoint
CREATE TABLE `wr_venue` (
	`id` text PRIMARY KEY NOT NULL,
	`profile` text NOT NULL,
	`updated_at` integer NOT NULL
);
