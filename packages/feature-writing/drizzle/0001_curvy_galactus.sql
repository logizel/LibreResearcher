CREATE TABLE `wr_check_results` (
	`id` text PRIMARY KEY NOT NULL,
	`claim_id` text,
	`section_id` text,
	`check_type` text NOT NULL,
	`ok` integer NOT NULL,
	`detail` text NOT NULL,
	`verdicts` text,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `wr_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`section_id`) REFERENCES `wr_sections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `wr_check_results_claim_idx` ON `wr_check_results` (`claim_id`,`check_type`);--> statement-breakpoint
CREATE INDEX `wr_check_results_section_idx` ON `wr_check_results` (`section_id`);--> statement-breakpoint
CREATE INDEX `wr_check_results_checked_at_idx` ON `wr_check_results` (`checked_at`);--> statement-breakpoint
CREATE TABLE `wr_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`text` text NOT NULL,
	`passage_ids` text NOT NULL,
	`run_ids` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `wr_sections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `wr_claims_section_idx` ON `wr_claims` (`section_id`);--> statement-breakpoint
CREATE INDEX `wr_claims_status_idx` ON `wr_claims` (`status`);--> statement-breakpoint
CREATE TABLE `wr_section_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`version` integer NOT NULL,
	`doc` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `wr_sections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wr_section_versions_section_version_uq` ON `wr_section_versions` (`section_id`,`version`);--> statement-breakpoint
CREATE INDEX `wr_section_versions_section_idx` ON `wr_section_versions` (`section_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `wr_sections` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`sort_order` integer NOT NULL,
	`gap_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `wr_sections_order_idx` ON `wr_sections` (`sort_order`);