CREATE TABLE `exp_proof_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`proof_id` text NOT NULL,
	`seq` integer NOT NULL,
	`proof` text NOT NULL,
	`verified` integer NOT NULL,
	`reason` text,
	`errors` text,
	`axioms` text NOT NULL,
	`proposed_by` text,
	`duration_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`proof_id`) REFERENCES `exp_proofs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exp_proof_attempts_seq` ON `exp_proof_attempts` (`proof_id`,`seq`);--> statement-breakpoint
CREATE TABLE `exp_proofs` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`statement` text NOT NULL,
	`theorem` text NOT NULL,
	`statement_hash` text NOT NULL,
	`claim` text,
	`status` text NOT NULL,
	`proof` text,
	`axioms` text NOT NULL,
	`reason` text,
	`lean_version` text NOT NULL,
	`mathlib_version` text NOT NULL,
	`attempts` integer NOT NULL,
	`created_at` integer NOT NULL,
	`checked_at` integer NOT NULL
);
