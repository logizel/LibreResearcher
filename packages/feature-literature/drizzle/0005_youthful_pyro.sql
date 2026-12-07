CREATE TABLE `lit_chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`passage_ids` text NOT NULL,
	`job_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lit_chat_messages_created_idx` ON `lit_chat_messages` (`created_at`);