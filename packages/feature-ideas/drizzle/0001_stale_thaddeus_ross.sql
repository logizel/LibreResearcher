CREATE TABLE `idea_choice` (
	`id` text PRIMARY KEY NOT NULL,
	`gap_id` text NOT NULL,
	`job_id` text NOT NULL,
	`chosen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `idea_debates` (
	`gap_id` text PRIMARY KEY NOT NULL,
	`map` text NOT NULL,
	`prior_work` text NOT NULL,
	`job_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `idea_gaps` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`evidence` text NOT NULL,
	`proposed_by` text NOT NULL,
	`reviews` text NOT NULL,
	`score` real,
	`job_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idea_gaps_job_idx` ON `idea_gaps` (`job_id`);