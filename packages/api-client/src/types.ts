export type CaseStatus =
  | "new"
  | "triaged"
  | "attributed"
  | "fixing"
  | "verified"
  | "closed"
  | "reopened";

export type CaseSignalType =
  | "zero_result"
  | "low_relevance"
  | "low_ctr"
  | "feedback"
  | "other";

export type CaseSeverity = "low" | "medium" | "high" | "critical";
export type CaseSource =
  | "manual"
  | "queryjudge"
  | "online_signal"
  | "feedback"
  | "csv_import";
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

export interface CaseDto {
  id: string;
  query: string;
  queryHash: string;
  title: string | null;
  description: string | null;
  source: CaseSource;
  status: CaseStatus;
  severity: CaseSeverity;
  signalType: CaseSignalType;
  affectedPv: number;
  occurrenceCount: number;
  symptomTags: string[];
  reasons: string[];
  variantId: string | null;
  variantKey: string | null;
  assigneeId: string | null;
  currentAttributionId: string | null;
  clusterId: string | null;
  sourceRoundId: string | null;
  experimentId: string | null;
  linkedRulesetVersion: string | null;
  linkedExperimentId: string | null;
  recurrenceCount: number;
  createdAt: string;
  updatedAt: string;
  allowedTransitions?: CaseStatus[];
  deduped?: true;
}

export interface CaseListInput {
  status?: CaseStatus;
  source?: CaseSource;
  severity?: CaseSeverity;
  clusterId?: string;
  assigneeId?: string;
  signalType?: CaseSignalType;
  variantId?: string;
  variantKey?: string;
  cursor?: string;
}

export interface CaseUpdateInput {
  id: string;
  assigneeId?: string | null;
  severity?: CaseSeverity;
  clusterId?: string | null;
  linkedRulesetVersion?: string | null;
  linkedExperimentId?: string | null;
}

export interface CaseListOutput {
  rows: CaseDto[];
  nextCursor?: string;
}

export interface CaseCreateInput {
  query: string;
  title?: string;
  description?: string;
  severity?: CaseSeverity;
  source?: CaseSource;
  signalType?: CaseSignalType;
  affectedPv?: number;
  symptomTags?: string[];
  reasons?: string[];
  experimentId?: string;
  variantId?: string;
  variantKey?: string;
}

export interface CaseSummary {
  total: number;
  open: number;
  closed: number;
  reopened: number;
  awaitingAttribution: number;
  recurrenceTotal: number;
  byStatus: Record<CaseStatus, number>;
  bySeverity: Record<CaseSeverity, number>;
  bySource: Record<CaseSource, number>;
}

export interface CaseStatsByVariantInput {
  /** ISO timestamp or YYYY-MM-DD; filters by createdAt (inclusive). */
  from?: string;
  /** ISO timestamp or YYYY-MM-DD; filters by createdAt (inclusive). */
  to?: string;
  /** 1..80 ids; each 1..200 characters. */
  variantIds?: string[];
  statuses?: CaseStatus[];
  /** When true, excludes "closed"; "reopened" still counts as open. */
  openOnly?: boolean;
  severity?: CaseSeverity;
}

export interface VariantStatusCounts {
  new: number;
  triaged: number;
  attributed: number;
  fixing: number;
  verified: number;
  closed: number;
  reopened: number;
}

export interface VariantSeverityCounts {
  low: number;
  medium: number;
  high: number;
  critical: number;
}

export interface VariantStatsRow {
  variantId: string;
  variantKey: string | null;
  total: number;
  byStatus: VariantStatusCounts;
  bySeverity: VariantSeverityCounts;
}

export interface CaseStatsByVariantOutput {
  variants: VariantStatsRow[];
  untagged: {
    total: number;
    byStatus: VariantStatusCounts;
    bySeverity: VariantSeverityCounts;
  };
}

export interface CaseExportInput {
  status?: CaseStatus;
  source?: CaseSource;
  severity?: CaseSeverity;
  from?: string;
  to?: string;
  maxRows?: number;
}

export interface CaseExportOutput {
  filename: string;
  contentType: "text/csv; charset=utf-8";
  content: string;
  rowCount: number;
  truncated: boolean;
}

export interface IngestItem {
  query: string;
  signal_type?: CaseSignalType;
  severity?: CaseSeverity;
  affected_pv?: number;
  description?: string;
  symptom_tags?: string[];
  reasons?: string[];
  experiment_id?: string;
  variant_key?: string;
  ruleset_version?: string;
  round_id?: string | null;
  snapshot_items?: { rank: number; item_id: string; title?: string; category?: string }[];
  metadata?: Record<string, unknown>;
}

export interface IngestInput {
  source: Exclude<CaseSource, "manual">;
  batch_id?: string;
  items: IngestItem[];
}

export interface IngestOutput {
  ingested: number;
  deduplicated: number;
  cluster_ids: string[];
  batch_id?: string;
  duplicate?: boolean;
  reopened?: number;
}

export interface ImportInput {
  format?: "csv" | "jsonl";
  content: string;
  dry_run?: boolean;
  skip_invalid?: boolean;
}

export interface ImportOutput {
  processed: number;
  ingested: number;
  deduplicated: number;
  reopened?: number;
  skipped: number;
  issues: { row: number; field?: string; message: string }[];
  dry_run: boolean;
}

export interface ClusterRepresentativeQuery {
  case_id: string;
  query: string;
  query_hash: string;
  affected_pv: number;
  symptom_tags: string[];
}

export interface SuggestedClusterSummary {
  cluster_id: string;
  title: string;
  status: ClusterStatus;
  affected_pv: number;
  case_count: number;
}

export interface ClusterHandoffSummary {
  handoff_id: string;
  status: "sent" | "failed";
  workbench_url: string | null;
  created_at: string;
}

export interface ClusterDto {
  cluster_id: string;
  title: string;
  status: ClusterStatus;
  signal_bucket: ClusterSignalBucket;
  root_cause_category: ClusterRootCauseCategory | null;
  root_cause_summary: string | null;
  confidence: number | null;
  recommendation: string | null;
  suggested_merge_cluster_ids: string[];
  suggested_merge_clusters: SuggestedClusterSummary[];
  last_handoff: ClusterHandoffSummary | null;
  affected_pv: number;
  case_count: number;
  representative_queries: ClusterRepresentativeQuery[];
  linked_ruleset_version: string | null;
  linked_experiment_id: string | null;
  assignee_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClusterListInput {
  status?: string;
  root_cause_category?: ClusterRootCauseCategory;
  signal_bucket?: ClusterSignalBucket;
  source?: CaseSource;
  assignee_id?: string;
  q?: string;
  attention?: string;
  limit?: number;
  cursor?: string;
}

export interface ClusterListOutput {
  clusters: ClusterDto[];
  next_cursor: string | null;
}

export interface ClusterEventDto {
  action: string;
  actor_id: string | null;
  detail: unknown;
  created_at: string;
}

export interface ClusterDetailDto extends ClusterDto {
  events: ClusterEventDto[];
  allowed_transitions: ClusterStatus[];
}

export interface ClusterUpdateInput {
  cluster_id: string;
  title?: string;
  assignee_id?: string | null;
  linked_ruleset_version?: string | null;
  linked_experiment_id?: string | null;
  root_cause_category?: ClusterRootCauseCategory | null;
  root_cause_summary?: string | null;
  confidence?: number | null;
  recommendation?: string | null;
  suggested_merge_cluster_ids?: string[] | null;
  status?: ClusterStatus;
}

export interface ClusterRunAttributionOutput {
  enqueued: boolean;
}

export interface ClusterPushInput {
  cluster_id: string;
  idempotency_key?: string;
}

export interface ClusterPushOutput {
  handoff_id: string;
  cluster_id: string;
  status: "sent";
  upstream_status: number;
  workbench_url: string | null;
  idempotency_key: string;
}

export interface ClusterMergeInput {
  cluster_ids: string[];
  target_cluster_id?: string;
}

export interface ClusterMergeOutput {
  target_cluster_id: string;
  source_cluster_ids: string[];
  moved_cases: number;
  cluster: ClusterDetailDto;
}

export interface ClusterSplitInput {
  cluster_id: string;
  case_ids: string[];
  target_cluster_id?: string;
  title?: string;
}

export interface ClusterSplitOutput {
  cluster_id: string;
  created_cluster_id?: string;
  moved_cases: number;
}

export interface ClusterReclusterOutput {
  cluster_id: string;
  moved_cases: number;
  processed: number;
  truncated: boolean;
  moved_to_cluster_ids: string[];
}

export interface QjSyncInput {
  round_id: string;
  max_score?: number;
  project_id?: string;
}

export interface QjSyncOutput {
  round_id: string;
  ingested: number;
  deduplicated: number;
  reopened?: number;
  cluster_ids: string[];
}

export interface SisterLinkCreateInput {
  type: SisterLinkDto["type"];
  name: string;
  endpoint?: string;
  token?: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
}

export interface SisterLinkUpdateInput {
  id: string;
  name?: string;
  endpoint?: string | null;
  token?: string | null;
  config?: Record<string, unknown> | null;
  enabled?: boolean;
}

export interface DashboardSummary {
  open_clusters: number;
  total_affected_pv: number;
  clusters_by_status: Record<ClusterStatus, number>;
  root_cause_distribution: Record<ClusterRootCauseCategory, number>;
  source_distribution: Record<CaseSource, number>;
  pending_verification: number;
  pending_attribution_clusters: number;
  merge_suggestion_clusters: number;
  handoff_sent_clusters: number;
}

export interface SisterLinkDto {
  id: string;
  type: "queryjudge" | "rulepilot" | "trafficlab";
  name: string;
  endpoint: string | null;
  has_token: boolean;
  config: Record<string, unknown>;
  enabled: boolean;
}

export interface ActionMeta {
  name: string;
  description: string;
  inputJsonSchema: unknown;
  permission: unknown;
  trustDefault: "auto" | "confirm";
}

export interface RequestOptions {
  timeoutMs?: number;
}

export interface ClientOptions {
  baseUrl: string;
  token: string;
  /** Defaults to "/v1"; use "/api" for pre-A2 servers. */
  apiPrefix?: string;
  /** Defaults to 10_000. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface CaseLoopClient {
  request<T = unknown>(
    action: string,
    input?: unknown,
    opts?: RequestOptions,
  ): Promise<T>;
  meta(): Promise<ActionMeta[]>;
  case: {
    list(input?: CaseListInput): Promise<CaseListOutput>;
    get(input: { id: string }): Promise<CaseDto>;
    create(input: CaseCreateInput): Promise<CaseDto>;
    update(input: CaseUpdateInput): Promise<CaseDto>;
    transition(input: { id: string; to: CaseStatus }): Promise<CaseDto>;
    summary(): Promise<CaseSummary>;
    statsByVariant(
      input?: CaseStatsByVariantInput,
    ): Promise<CaseStatsByVariantOutput>;
    export(input?: CaseExportInput): Promise<CaseExportOutput>;
  };
  ingest(input: IngestInput): Promise<IngestOutput>;
  importCases(input: ImportInput): Promise<ImportOutput>;
  qj: {
    sync(input: QjSyncInput): Promise<QjSyncOutput>;
  };
  cluster: {
    list(input?: ClusterListInput): Promise<ClusterListOutput>;
    get(input: { cluster_id: string }): Promise<ClusterDetailDto>;
    update(input: ClusterUpdateInput): Promise<ClusterDetailDto>;
    merge(input: ClusterMergeInput): Promise<ClusterMergeOutput>;
    split(input: ClusterSplitInput): Promise<ClusterSplitOutput>;
    recluster(input: {
      cluster_id: string;
    }): Promise<ClusterReclusterOutput>;
    runAttribution(input: {
      cluster_id: string;
    }): Promise<ClusterRunAttributionOutput>;
    pushToRulePilot(input: ClusterPushInput): Promise<ClusterPushOutput>;
  };
  dashboard: {
    summary(): Promise<DashboardSummary>;
  };
  sisterLink: {
    list(): Promise<SisterLinkDto[]>;
    create(input: SisterLinkCreateInput): Promise<SisterLinkDto>;
    update(input: SisterLinkUpdateInput): Promise<SisterLinkDto>;
    delete(input: { id: string }): Promise<{ ok: true }>;
  };
}
