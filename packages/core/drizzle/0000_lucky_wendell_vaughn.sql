CREATE TABLE `core_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`key` text NOT NULL,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`status` text NOT NULL,
	`response` text,
	`created_at` integer NOT NULL,
	`responded_at` integer,
	FOREIGN KEY (`job_id`) REFERENCES `core_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `core_approvals_job_key_uq` ON `core_approvals` (`job_id`,`key`);--> statement-breakpoint
CREATE TABLE `core_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`ts` integer NOT NULL,
	`actor` text NOT NULL,
	`module` text NOT NULL,
	`action` text NOT NULL,
	`job_id` text,
	`model` text,
	`prompt_hash` text,
	`detail` text
);
--> statement-breakpoint
CREATE INDEX `core_audit_ts_idx` ON `core_audit` (`ts`);--> statement-breakpoint
CREATE TABLE `core_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`module` text NOT NULL,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`input` text NOT NULL,
	`checkpoint` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`steps` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `core_jobs_status_idx` ON `core_jobs` (`status`);--> statement-breakpoint
CREATE TABLE `core_project` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`topic` text NOT NULL,
	`venue` text NOT NULL,
	`year_from` integer NOT NULL,
	`year_to` integer NOT NULL,
	`created_at` integer NOT NULL
);
