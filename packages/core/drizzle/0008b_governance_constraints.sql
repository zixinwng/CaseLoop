-- Legacy enum mapping (sources, statuses, snapshot triggers, LLM purposes).
UPDATE `cases` SET `source` = 'feedback' WHERE `source` = 'webhook';--> statement-breakpoint
UPDATE `cases` SET `source` = 'online_signal' WHERE `source` = 'patrol';--> statement-breakpoint
UPDATE `cases` SET `status` = 'verified' WHERE `status` = 'pending_regression';--> statement-breakpoint
UPDATE `snapshots` SET `trigger` = 'ingest' WHERE `trigger` IN ('patrol', 'regression');--> statement-breakpoint
UPDATE `llm_providers` SET `purpose` = 'attribution' WHERE `purpose` IN ('patrol', 'regression');--> statement-breakpoint
UPDATE `llm_providers` SET `purpose` = 'clustering' WHERE `purpose` = 'description';--> statement-breakpoint
UPDATE `cases` SET `occurrence_count` = max(1, `recurrence_count` + 1);--> statement-breakpoint
DELETE FROM `queue_jobs` WHERE `queue` IN ('case-patrol', 'case-regression');--> statement-breakpoint
-- Hold child rows without FK constraints while `cases` is rebuilt (SQLite
-- cannot change NOT NULL in place and DROP TABLE would violate FKs).
CREATE TABLE `case_events_legacy` AS SELECT * FROM `case_events`;--> statement-breakpoint
CREATE TABLE `attributions_legacy` AS SELECT * FROM `attributions`;--> statement-breakpoint
CREATE TABLE `snapshots_legacy` AS SELECT * FROM `snapshots`;--> statement-breakpoint
DROP TABLE `case_events`;--> statement-breakpoint
DROP TABLE `attributions`;--> statement-breakpoint
DROP TABLE `snapshots`;--> statement-breakpoint
CREATE TABLE `cases_legacy` AS SELECT * FROM `cases`;--> statement-breakpoint
DROP TABLE `cases`;--> statement-breakpoint
CREATE TABLE `cases` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`query` text NOT NULL,
	`query_hash` text NOT NULL,
	`title` text,
	`description` text,
	`source` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`severity` text DEFAULT 'medium' NOT NULL,
	`signal_type` text DEFAULT 'low_relevance' NOT NULL,
	`affected_pv` integer DEFAULT 0 NOT NULL,
	`occurrence_count` integer DEFAULT 1 NOT NULL,
	`symptom_tags_json` text,
	`reasons_json` text,
	`assignee_id` text,
	`current_attribution_id` text,
	`cluster_id` text,
	`variant_id` text,
	`variant_key` text,
	`source_round_id` text,
	`experiment_id` text,
	`linked_ruleset_version` text,
	`linked_experiment_id` text,
	`recurrence_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
INSERT INTO `cases` (
	`id`, `tenant_id`, `query`, `query_hash`, `title`, `description`, `source`,
	`status`, `severity`, `signal_type`, `affected_pv`, `occurrence_count`,
	`symptom_tags_json`, `reasons_json`, `assignee_id`, `current_attribution_id`,
	`cluster_id`, `variant_id`, `variant_key`, `source_round_id`, `experiment_id`,
	`linked_ruleset_version`, `linked_experiment_id`, `recurrence_count`,
	`created_at`, `updated_at`
)
SELECT
	`id`, `tenant_id`, `query`, `query_hash`, `title`, `description`, `source`,
	`status`, `severity`, `signal_type`, `affected_pv`, `occurrence_count`,
	`symptom_tags_json`, `reasons_json`, `assignee_id`, `current_attribution_id`,
	`cluster_id`, `variant_id`, `variant_key`, `source_round_id`, `experiment_id`,
	`linked_ruleset_version`, `linked_experiment_id`, `recurrence_count`,
	`created_at`, `updated_at`
FROM `cases_legacy`;
--> statement-breakpoint
CREATE INDEX `cases_tenant_status_idx` ON `cases` (`tenant_id`,`status`);--> statement-breakpoint
CREATE INDEX `cases_tenant_query_idx` ON `cases` (`tenant_id`,`query`);--> statement-breakpoint
CREATE INDEX `cases_tenant_query_hash_idx` ON `cases` (`tenant_id`,`query_hash`,`status`);--> statement-breakpoint
CREATE INDEX `cases_tenant_cluster_idx` ON `cases` (`tenant_id`,`cluster_id`);--> statement-breakpoint
CREATE INDEX `cases_tenant_source_round_idx` ON `cases` (`tenant_id`,`source_round_id`);--> statement-breakpoint
CREATE INDEX `cases_tenant_affected_pv_idx` ON `cases` (`tenant_id`,`affected_pv`);--> statement-breakpoint
CREATE INDEX `cases_tenant_variant_idx` ON `cases` (`tenant_id`,`variant_id`);--> statement-breakpoint
CREATE INDEX `cases_tenant_variant_key_idx` ON `cases` (`tenant_id`,`variant_key`);--> statement-breakpoint
CREATE TABLE `snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`case_id` text,
	`connector_id` text NOT NULL,
	`query` text NOT NULL,
	`items` text NOT NULL,
	`raw_json` text,
	`truncated` integer DEFAULT false NOT NULL,
	`diff_summary` text,
	`trigger` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `snapshots` SELECT * FROM `snapshots_legacy`;--> statement-breakpoint
CREATE INDEX `snapshots_tenant_case_idx` ON `snapshots` (`tenant_id`,`case_id`);--> statement-breakpoint
CREATE INDEX `snapshots_tenant_created_idx` ON `snapshots` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `case_events` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`actor_type` text NOT NULL,
	`actor_id` text,
	`kind` text NOT NULL,
	`from_status` text,
	`to_status` text,
	`payload` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `case_events` SELECT * FROM `case_events_legacy`;--> statement-breakpoint
CREATE INDEX `case_events_case_created_idx` ON `case_events` (`case_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `attributions` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`category` text NOT NULL,
	`hypothesis` text NOT NULL,
	`confidence` integer,
	`evidence` text,
	`status` text DEFAULT 'proposed' NOT NULL,
	`proposed_by` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `attributions` SELECT * FROM `attributions_legacy`;--> statement-breakpoint
CREATE INDEX `attributions_case_idx` ON `attributions` (`case_id`);--> statement-breakpoint
DROP TABLE `cases_legacy`;--> statement-breakpoint
DROP TABLE `snapshots_legacy`;--> statement-breakpoint
DROP TABLE `case_events_legacy`;--> statement-breakpoint
DROP TABLE `attributions_legacy`;--> statement-breakpoint
DROP TABLE `patrol_queries`;--> statement-breakpoint
DROP TABLE `patrol_tasks`;--> statement-breakpoint
DROP TABLE `patrol_runs`;--> statement-breakpoint
DROP TABLE `patrol_hits`;--> statement-breakpoint
DROP TABLE `regression_runs`;--> statement-breakpoint
DROP TABLE `qj_integrations`;
