CREATE TABLE `lit_citations` (
	`citing_paper_id` text NOT NULL,
	`cited_paper_id` text NOT NULL,
	PRIMARY KEY(`citing_paper_id`, `cited_paper_id`)
);
--> statement-breakpoint
CREATE INDEX `lit_citations_cited_idx` ON `lit_citations` (`cited_paper_id`);--> statement-breakpoint
CREATE TABLE `lit_evidence` (
	`paper_id` text NOT NULL,
	`column` text NOT NULL,
	`value` text NOT NULL,
	`passage_id` text NOT NULL,
	`confirmed` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`paper_id`, `column`)
);
--> statement-breakpoint
CREATE TABLE `lit_papers` (
	`id` text PRIMARY KEY NOT NULL,
	`dedup_key` text NOT NULL,
	`doi` text,
	`arxiv_id` text,
	`pmid` text,
	`title` text NOT NULL,
	`year` integer NOT NULL,
	`authors` text NOT NULL,
	`venue` text,
	`abstract` text,
	`oa_pdf_url` text,
	`sources` text NOT NULL,
	`source_ids` text NOT NULL,
	`relevance` real,
	`included` integer,
	`pdf_path` text,
	`pdf_status` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lit_papers_dedup_key_uq` ON `lit_papers` (`dedup_key`);--> statement-breakpoint
CREATE TABLE `lit_passages` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`text` text NOT NULL,
	`page` integer NOT NULL,
	`bbox` text,
	`section` text,
	`kind` text NOT NULL,
	`hidden_text_flag` integer DEFAULT false NOT NULL,
	`vec_rowid` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lit_passages_paper_idx` ON `lit_passages` (`paper_id`);--> statement-breakpoint
CREATE TABLE `lit_plans` (
	`job_id` text PRIMARY KEY NOT NULL,
	`topic` text NOT NULL,
	`venue` text NOT NULL,
	`year_from` integer NOT NULL,
	`year_to` integer NOT NULL,
	`brief` text NOT NULL,
	`sub_questions` text NOT NULL,
	`queries` text NOT NULL,
	`approved` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lit_screening` (
	`paper_id` text NOT NULL,
	`by` text NOT NULL,
	`decision` text NOT NULL,
	`reason` text NOT NULL,
	`ts` integer NOT NULL,
	PRIMARY KEY(`paper_id`, `by`)
);
--> statement-breakpoint
CREATE TABLE `lit_search_log` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`query` text NOT NULL,
	`sub_question_id` text,
	`result_count` integer NOT NULL,
	`ts` integer NOT NULL,
	`job_id` text
);
--> statement-breakpoint
CREATE INDEX `lit_search_log_job_idx` ON `lit_search_log` (`job_id`);