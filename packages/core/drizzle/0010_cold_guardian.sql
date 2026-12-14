CREATE TABLE `cluster_handoffs` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`cluster_id` text NOT NULL,
	`provider` text DEFAULT 'rulepilot' NOT NULL,
	`idempotency_key` text NOT NULL,
	`delivery_id` text NOT NULL,
	`status` text NOT NULL,
	`request_hash` text NOT NULL,
	`upstream_status` integer,
	`workbench_url` text,
	`error_code` text,
	`requested_by` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cluster_handoffs_tenant_idempotency_idx` ON `cluster_handoffs` (`tenant_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `cluster_handoffs_tenant_cluster_idx` ON `cluster_handoffs` (`tenant_id`,`cluster_id`);--> statement-breakpoint
CREATE INDEX `cluster_handoffs_tenant_status_idx` ON `cluster_handoffs` (`tenant_id`,`status`);--> statement-breakpoint
ALTER TABLE `problem_clusters` ADD `recommendation` text;--> statement-breakpoint
ALTER TABLE `problem_clusters` ADD `suggested_merge_cluster_ids_json` text;