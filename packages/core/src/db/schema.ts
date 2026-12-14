import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// QueryJudge-style timestamp helper: integer unix seconds, DB-side default.
const createdAt = () =>
  integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`);

const updatedAt = () =>
  integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`);

export const tenants = sqliteTable("tenants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  status: text("status", { enum: ["active", "disabled"] })
    .notNull()
    .default("active"),
  createdAt: createdAt(),
});

export type MembershipRole = "tenant_admin" | "member" | "viewer";

export const memberships = sqliteTable(
  "memberships",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    role: text("role", {
      enum: ["tenant_admin", "member", "viewer"],
    }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("memberships_user_tenant_idx").on(t.userId, t.tenantId)],
);

export const setupState = sqliteTable("setup_state", {
  id: text("id").primaryKey(),
  createdAt: createdAt(),
});

export const apiTokens = sqliteTable("api_tokens", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  scopes: text("scopes"), // JSON 数组，nullable（null = ["*"]）
  prefix: text("prefix").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
  revokedAt: integer("revoked_at", { mode: "timestamp" }),
});

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    userId: text("user_id"), // null = system action
    action: text("action").notNull(), // "token.create"
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    detail: text("detail"), // JSON, redacted
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_logs_tenant_id_created_at_idx").on(t.tenantId, t.createdAt),
  ],
);

export type CaseSource =
  | "manual"
  | "queryjudge"
  | "online_signal"
  | "feedback"
  | "csv_import";
export type CaseStatus =
  | "new"
  | "triaged"
  | "attributed"
  | "fixing"
  | "verified"
  | "closed"
  | "reopened";
export type CaseSeverity = "low" | "medium" | "high" | "critical";
export type CaseSignalType =
  | "zero_result"
  | "low_relevance"
  | "low_ctr"
  | "feedback"
  | "other";

export const CASE_SOURCES = [
  "manual",
  "queryjudge",
  "online_signal",
  "feedback",
  "csv_import",
] as const satisfies readonly CaseSource[];

export const CASE_STATUSES = [
  "new",
  "triaged",
  "attributed",
  "fixing",
  "verified",
  "closed",
  "reopened",
] as const satisfies readonly CaseStatus[];

export const cases = sqliteTable(
  "cases",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    query: text("query").notNull(),
    queryHash: text("query_hash").notNull(),
    title: text("title"),
    description: text("description"),
    source: text("source", { enum: CASE_SOURCES }).notNull(),
    status: text("status", { enum: CASE_STATUSES })
      .notNull()
      .default("new"),
    severity: text("severity", {
      enum: ["low", "medium", "high", "critical"],
    })
      .notNull()
      .default("medium"),
    signalType: text("signal_type", {
      enum: ["zero_result", "low_relevance", "low_ctr", "feedback", "other"],
    })
      .notNull()
      .default("low_relevance"),
    affectedPv: integer("affected_pv").notNull().default(0),
    occurrenceCount: integer("occurrence_count").notNull().default(1),
    symptomTagsJson: text("symptom_tags_json"),
    reasonsJson: text("reasons_json"),
    assigneeId: text("assignee_id"),
    currentAttributionId: text("current_attribution_id"),
    clusterId: text("cluster_id"),
    variantId: text("variant_id"),
    variantKey: text("variant_key"),
    sourceRoundId: text("source_round_id"),
    experimentId: text("experiment_id"),
    linkedRulesetVersion: text("linked_ruleset_version"),
    linkedExperimentId: text("linked_experiment_id"),
    recurrenceCount: integer("recurrence_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("cases_tenant_status_idx").on(t.tenantId, t.status),
    index("cases_tenant_query_idx").on(t.tenantId, t.query),
    index("cases_tenant_query_hash_idx").on(t.tenantId, t.queryHash, t.status),
    index("cases_tenant_cluster_idx").on(t.tenantId, t.clusterId),
    index("cases_tenant_source_round_idx").on(t.tenantId, t.sourceRoundId),
    index("cases_tenant_affected_pv_idx").on(t.tenantId, t.affectedPv),
    index("cases_tenant_variant_idx").on(t.tenantId, t.variantId),
    index("cases_tenant_variant_key_idx").on(t.tenantId, t.variantKey),
  ],
);

export const caseEvents = sqliteTable(
  "case_events",
  {
    id: text("id").primaryKey(),
    caseId: text("case_id")
      .notNull()
      .references(() => cases.id),
    actorType: text("actor_type", { enum: ["user", "token", "system"] }).notNull(),
    actorId: text("actor_id"),
    kind: text("kind", {
      enum: ["transition", "attribution", "evidence", "snapshot", "note"],
    }).notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    payload: text("payload"), // JSON
    createdAt: createdAt(),
  },
  (t) => [index("case_events_case_created_idx").on(t.caseId, t.createdAt)],
);

export type AttributionCategory =
  | "分词"
  | "同义词"
  | "召回"
  | "排序"
  | "数据"
  | "前端"
  | "其他";

export const attributions = sqliteTable(
  "attributions",
  {
    id: text("id").primaryKey(),
    caseId: text("case_id")
      .notNull()
      .references(() => cases.id),
    category: text("category", {
      enum: ["分词", "同义词", "召回", "排序", "数据", "前端", "其他"],
    }).notNull(),
    hypothesis: text("hypothesis").notNull(),
    confidence: integer("confidence"), // 0-100，可空（人类归因）
    evidence: text("evidence"), // JSON 数组
    status: text("status", { enum: ["proposed", "confirmed", "rejected"] })
      .notNull()
      .default("proposed"),
    proposedBy: text("proposed_by", { enum: ["human", "agent"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("attributions_case_idx").on(t.caseId)],
);

export const snapshots = sqliteTable(
  "snapshots",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    caseId: text("case_id").references(() => cases.id),
    connectorId: text("connector_id").notNull(),
    query: text("query").notNull(),
    items: text("items").notNull(), // normalized JSON 数组
    rawJson: text("raw_json"), // 截断存储
    truncated: integer("truncated", { mode: "boolean" })
      .notNull()
      .default(false),
    diffSummary: text("diff_summary"), // vs 同 case+connector 前一快照，首个为 null
    trigger: text("trigger", {
      enum: ["enrichment", "manual", "ingest"],
    }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("snapshots_tenant_case_idx").on(t.tenantId, t.caseId),
    index("snapshots_tenant_created_idx").on(t.tenantId, t.createdAt),
  ],
);

export const searchConnectors = sqliteTable("search_connectors", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  name: text("name").notNull(),
  type: text("type", { enum: ["generic", "elasticsearch", "solr"] }).notNull(),
  endpoint: text("endpoint").notNull(),
  authConfig: text("auth_config").notNull(), // enc:v1:… 加密 JSON
  requestTpl: text("request_tpl").notNull(),
  responseMap: text("response_map").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const trustPolicies = sqliteTable(
  "trust_policies",
  {
    tenantId: text("tenant_id").notNull(),
    action: text("action").notNull(),
    trust: text("trust", { enum: ["auto", "confirm"] }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.action] })],
);

export type LlmPurpose = "attribution" | "embedding" | "clustering";
export type LlmProviderType = "openai_compat" | "workers_ai";

export const LLM_PURPOSES = [
  "attribution",
  "embedding",
  "clustering",
] as const satisfies readonly LlmPurpose[];

export const llmProviders = sqliteTable("llm_providers", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  name: text("name").notNull(),
  purpose: text("purpose", { enum: LLM_PURPOSES }).notNull(),
  type: text("type", { enum: ["openai_compat", "workers_ai"] }).notNull(),
  baseUrl: text("base_url"), // nullable；openai_compat 必填
  model: text("model").notNull(),
  apiKey: text("api_key"), // enc:v1:…，nullable
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type ClusterStatus =
  | "open"
  | "attributed"
  | "fixing"
  | "verified"
  | "closed";
export type ClusterSignalBucket =
  | "zero_result"
  | "low_relevance"
  | "low_ctr"
  | "feedback"
  | "mixed";
export type ClusterRootCauseCategory =
  | "tokenization"
  | "synonym"
  | "recall"
  | "ranking"
  | "data"
  | "frontend"
  | "other";

export const CLUSTER_ROOT_CAUSE_CATEGORIES = [
  "tokenization",
  "synonym",
  "recall",
  "ranking",
  "data",
  "frontend",
  "other",
] as const satisfies readonly ClusterRootCauseCategory[];

export const problemClusters = sqliteTable(
  "problem_clusters",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    clusterKey: text("cluster_key").notNull(),
    title: text("title").notNull(),
    status: text("status", {
      enum: ["open", "attributed", "fixing", "verified", "closed"],
    })
      .notNull()
      .default("open"),
    signalBucket: text("signal_bucket", {
      enum: ["zero_result", "low_relevance", "low_ctr", "feedback", "mixed"],
    }).notNull(),
    rootCauseCategory: text("root_cause_category", {
      enum: [
        "tokenization",
        "synonym",
        "recall",
        "ranking",
        "data",
        "frontend",
        "other",
      ],
    }),
    rootCauseSummary: text("root_cause_summary"),
    confidence: integer("confidence"),
    recommendation: text("recommendation"),
    suggestedMergeClusterIdsJson: text("suggested_merge_cluster_ids_json"),
    affectedPv: integer("affected_pv").notNull().default(0),
    caseCount: integer("case_count").notNull().default(0),
    centroidEmbeddingJson: text("centroid_embedding_json"),
    assigneeId: text("assignee_id"),
    linkedRulesetVersion: text("linked_ruleset_version"),
    linkedExperimentId: text("linked_experiment_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("problem_clusters_tenant_key_idx").on(t.tenantId, t.clusterKey),
    index("problem_clusters_tenant_status_pv_idx").on(
      t.tenantId,
      t.status,
      t.affectedPv,
    ),
    index("problem_clusters_tenant_root_cause_idx").on(
      t.tenantId,
      t.rootCauseCategory,
    ),
    index("problem_clusters_tenant_signal_idx").on(t.tenantId, t.signalBucket),
    index("problem_clusters_tenant_assignee_idx").on(t.tenantId, t.assigneeId),
  ],
);

/**
 * Outbound cluster handoff attempts (CaseLoop -> RulePilot). A retry with the
 * same `(tenant_id, idempotency_key)` reuses the delivery id so the receiver
 * can dedupe.
 */
export const clusterHandoffs = sqliteTable(
  "cluster_handoffs",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    clusterId: text("cluster_id").notNull(),
    provider: text("provider", { enum: ["rulepilot"] })
      .notNull()
      .default("rulepilot"),
    idempotencyKey: text("idempotency_key").notNull(),
    deliveryId: text("delivery_id").notNull(),
    status: text("status", { enum: ["sent", "failed"] }).notNull(),
    requestHash: text("request_hash").notNull(),
    upstreamStatus: integer("upstream_status"),
    workbenchUrl: text("workbench_url"),
    errorCode: text("error_code"),
    requestedBy: text("requested_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("cluster_handoffs_tenant_idempotency_idx").on(
      t.tenantId,
      t.idempotencyKey,
    ),
    index("cluster_handoffs_tenant_cluster_idx").on(t.tenantId, t.clusterId),
    index("cluster_handoffs_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

/** Idempotency ledger for inbound webhooks and ingest items (>= 7 days). */
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    tenantId: text("tenant_id").notNull(),
    provider: text("provider", {
      enum: ["queryjudge", "rulepilot", "trafficlab", "ingest"],
    }).notNull(),
    deliveryId: text("delivery_id").notNull(),
    eventType: text("event_type").notNull(),
    processedAt: integer("processed_at", { mode: "timestamp" }).notNull(),
    payloadHash: text("payload_hash").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.provider, t.deliveryId] }),
    index("webhook_deliveries_processed_at_idx").on(t.processedAt),
  ],
);

/** Sister-system links (QueryJudge / RulePilot / TrafficLab). */
export const sisterLinks = sqliteTable(
  "sister_links",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    type: text("type", {
      enum: ["queryjudge", "rulepilot", "trafficlab"],
    }).notNull(),
    name: text("name").notNull(),
    endpoint: text("endpoint"),
    tokenEncrypted: text("token_encrypted"), // enc:v1: AES-256-GCM
    configJson: text("config_json"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [index("sister_links_tenant_type_idx").on(t.tenantId, t.type)],
);

export const playbooks = sqliteTable(
  "playbooks",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    name: text("name").notNull(),
    steps: text("steps").notNull(), // JSON PlaybookStep[]
    isDefault: integer("is_default", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("playbooks_tenant_idx").on(t.tenantId)],
);

/** Node runtime's durable job queue; unused (empty) on Cloudflare Queues. */
export const queueJobs = sqliteTable(
  "queue_jobs",
  {
    id: text("id").primaryKey(),
    queue: text("queue", {
      enum: ["case-enrich", "case-ingest", "case-attribution"],
    }).notNull(),
    body: text("body").notNull(),
    status: text("status", {
      enum: ["pending", "running", "done", "failed"],
    })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: integer("available_at", { mode: "timestamp" }).notNull(),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("queue_jobs_status_available_idx").on(t.status, t.availableAt),
  ],
);

export type AttributionRunStatus = "running" | "completed" | "failed";

export const attributionRuns = sqliteTable(
  "attribution_runs",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    caseId: text("case_id").notNull(),
    playbookId: text("playbook_id").notNull(),
    status: text("status", {
      enum: ["running", "completed", "failed"],
    }).notNull(),
    steps: text("steps"), // JSON StepResult[]，nullable
    llmError: text("llm_error"), // nullable
    attributionId: text("attribution_id"), // 产出的归因，nullable
    startedAt: integer("started_at", { mode: "timestamp" }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("attribution_runs_tenant_case_idx").on(t.tenantId, t.caseId),
  ],
);
