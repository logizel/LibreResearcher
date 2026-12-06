CREATE TABLE `exp_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`setup_id` text NOT NULL,
	`job_id` text NOT NULL,
	`seq` integer NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`rationale` text NOT NULL,
	`proposed_by` text,
	`method_diff` text NOT NULL,
	`method_path` text NOT NULL,
	`metrics` text NOT NULL,
	`score` real,
	`kept` integer NOT NULL,
	`log_path` text NOT NULL,
	`python_version` text NOT NULL,
	`packages` text NOT NULL,
	`started_at` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	FOREIGN KEY (`setup_id`) REFERENCES `exp_setups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exp_runs_setup_seq` ON `exp_runs` (`setup_id`,`seq`);--> statement-breakpoint
CREATE TABLE `exp_setups` (
	`id` text PRIMARY KEY NOT NULL,
	`gap_id` text NOT NULL,
	`gap_description` text NOT NULL,
	`job_id` text NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`proposal` text NOT NULL,
	`metric` text NOT NULL,
	`goal` text NOT NULL,
	`dataset_hash` text,
	`eval_script_hash` text,
	`lock_hash` text,
	`env_hash` text,
	`python_version` text,
	`packages` text,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
DROP TABLE `exp_demo_items`;