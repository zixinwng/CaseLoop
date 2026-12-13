CREATE TABLE `problem_clusters` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`cluster_key` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`signal_bucket` text NOT NULL,
	`root_cause_category` text,
	`root_cause_summary` text,
	`confidence` integer,
	`affected_pv` integer DEFAULT 0 NOT NULL,
	`case_count` integer DEFAULT 0 NOT NULL,
	`centroid_embedding_json` text,
	`assignee_id` text,
	`linked_ruleset_version` text,
	`linked_experiment_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `problem_clusters_tenant_key_idx` ON `problem_clusters` (`tenant_id`,`cluster_key`);--> statement-breakpoint
CREATE INDEX `problem_clusters_tenant_status_pv_idx` ON `problem_clusters` (`tenant_id`,`status`,`affected_pv`);--> statement-breakpoint
CREATE INDEX `problem_clusters_tenant_root_cause_idx` ON `problem_clusters` (`tenant_id`,`root_cause_category`);--> statement-breakpoint
CREATE INDEX `problem_clusters_tenant_signal_idx` ON `problem_clusters` (`tenant_id`,`signal_bucket`);--> statement-breakpoint
CREATE INDEX `problem_clusters_tenant_assignee_idx` ON `problem_clusters` (`tenant_id`,`assignee_id`);--> statement-breakpoint
CREATE TABLE `webhook_deliveries` (
	`tenant_id` text NOT NULL,
	`provider` text NOT NULL,
	`delivery_id` text NOT NULL,
	`event_type` text NOT NULL,
	`processed_at` integer NOT NULL,
	`payload_hash` text NOT NULL,
	PRIMARY KEY(`tenant_id`, `provider`, `delivery_id`)
);
--> statement-breakpoint
CREATE INDEX `webhook_deliveries_processed_at_idx` ON `webhook_deliveries` (`processed_at`);--> statement-breakpoint
CREATE TABLE `sister_links` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`endpoint` text,
	`token_encrypted` text,
	`config_json` text,
	`enabled` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sister_links_tenant_type_idx` ON `sister_links` (`tenant_id`,`type`);--> statement-breakpoint
ALTER TABLE `cases` ADD `query_hash` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `signal_type` text DEFAULT 'low_relevance' NOT NULL;--> statement-breakpoint
ALTER TABLE `cases` ADD `affected_pv` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `cases` ADD `occurrence_count` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `cases` ADD `symptom_tags_json` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `reasons_json` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `cluster_id` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `source_round_id` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `experiment_id` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `linked_ruleset_version` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `linked_experiment_id` text;--> statement-breakpoint
CREATE INDEX `cases_tenant_query_hash_idx` ON `cases` (`tenant_id`,`query_hash`,`status`);--> statement-breakpoint
CREATE INDEX `cases_tenant_cluster_idx` ON `cases` (`tenant_id`,`cluster_id`);--> statement-breakpoint
CREATE INDEX `cases_tenant_source_round_idx` ON `cases` (`tenant_id`,`source_round_id`);--> statement-breakpoint
CREATE INDEX `cases_tenant_affected_pv_idx` ON `cases` (`tenant_id`,`affected_pv`);
