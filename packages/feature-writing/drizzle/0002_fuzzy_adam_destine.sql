PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_wr_check_results` (
	`id` text PRIMARY KEY NOT NULL,
	`claim_id` text,
	`section_id` text,
	`check_type` text NOT NULL,
	`ok` integer NOT NULL,
	`detail` text NOT NULL,
	`verdicts` text,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `wr_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`section_id`) REFERENCES `wr_sections`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "wr_check_results_target_chk" CHECK("__new_wr_check_results"."claim_id" IS NOT NULL OR "__new_wr_check_results"."section_id" IS NOT NULL)
);
--> statement-breakpoint
INSERT INTO `__new_wr_check_results`("id", "claim_id", "section_id", "check_type", "ok", "detail", "verdicts", "checked_at") SELECT "id", "claim_id", "section_id", "check_type", "ok", "detail", "verdicts", "checked_at" FROM `wr_check_results`;--> statement-breakpoint
DROP TABLE `wr_check_results`;--> statement-breakpoint
ALTER TABLE `__new_wr_check_results` RENAME TO `wr_check_results`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `wr_check_results_claim_idx` ON `wr_check_results` (`claim_id`,`check_type`);--> statement-breakpoint
CREATE INDEX `wr_check_results_section_idx` ON `wr_check_results` (`section_id`);--> statement-breakpoint
CREATE INDEX `wr_check_results_checked_at_idx` ON `wr_check_results` (`checked_at`);