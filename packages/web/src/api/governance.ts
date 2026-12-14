/**
 * REST bindings for the governance workbench. Clusters, the dashboard and the
 * CSV/JSONL import endpoint are `snake_case` REST contracts (design D9/D10);
 * Case CLI-style actions stay on the `/api/actions/*` bridge.
 */

import { api } from "./client";
import type {
  CaseSource,
  ClusterLike,
  ClusterStatus,
  RootCauseCategory,
  SignalBucket,
} from "../utils/clusters";
import type { GovernanceSummary } from "../utils/dashboard";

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

export interface ClusterDto extends ClusterLike {
  recommendation: string | null;
  suggested_merge_cluster_ids: string[];
  suggested_merge_clusters: SuggestedClusterSummary[];
  last_handoff: ClusterHandoffSummary | null;
  representative_queries: ClusterRepresentativeQuery[];
  created_at: string;
  updated_at: string;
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

export interface ClusterListResponse {
  clusters: ClusterDto[];
  next_cursor: string | null;
}

export type ClusterAttention =
  | "pending_attribution"
  | "merge_suggestion"
  | "handoff_sent";

export interface ClusterListParams {
  status?: readonly string[];
  rootCauseCategory?: RootCauseCategory;
  signalBucket?: SignalBucket;
  source?: CaseSource;
  assigneeId?: string;
  q?: string;
  attention?: ClusterAttention;
  limit?: number;
  cursor?: string;
}

export interface ClusterUpdateInput {
  title?: string;
  assignee_id?: string | null;
  linked_ruleset_version?: string | null;
  linked_experiment_id?: string | null;
  root_cause_category?: RootCauseCategory | null;
  root_cause_summary?: string | null;
  confidence?: number | null;
  recommendation?: string | null;
  suggested_merge_cluster_ids?: string[] | null;
  status?: ClusterStatus;
}

export interface ClusterRunAttributionOutput {
  enqueued: boolean;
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

export interface ImportRequest {
  format: "csv" | "jsonl";
  content: string;
  dry_run: boolean;
  skip_invalid?: boolean;
}

export interface ImportResponse {
  dry_run: boolean;
  total: number;
  valid: number;
  invalid: number;
  created: number;
  deduplicated: number;
  issues: { line: number; message: string; field?: string }[];
  cluster_ids: string[];
  batch_id: string;
  preview?: Record<string, unknown>[];
  duplicate?: boolean;
}

function toQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

export function buildClusterListQuery(params: ClusterListParams): string {
  const status = params.status?.filter((value) => value !== "");
  return toQuery({
    status: status !== undefined && status.length > 0 ? status.join(",") : undefined,
    root_cause_category: params.rootCauseCategory,
    signal_bucket: params.signalBucket,
    source: params.source,
    assignee_id: params.assigneeId?.trim(),
    q: params.q?.trim(),
    attention: params.attention,
    limit: params.limit,
    cursor: params.cursor,
  });
}

function clusterPath(clusterId: string, suffix = ""): string {
  return `/api/clusters/${encodeURIComponent(clusterId)}${suffix}`;
}

export function listClusters(
  params: ClusterListParams = {},
): Promise<ClusterListResponse> {
  return api<ClusterListResponse>(`/api/clusters${buildClusterListQuery(params)}`);
}

export function getCluster(clusterId: string): Promise<ClusterDetailDto> {
  return api<ClusterDetailDto>(clusterPath(clusterId));
}

export function updateCluster(
  clusterId: string,
  input: ClusterUpdateInput,
): Promise<ClusterDetailDto> {
  return api<ClusterDetailDto>(clusterPath(clusterId), {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function mergeClusters(
  input: ClusterMergeInput,
): Promise<ClusterMergeOutput> {
  return api<ClusterMergeOutput>("/api/clusters/merge", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function splitCluster(
  clusterId: string,
  input: ClusterSplitInput,
): Promise<ClusterSplitOutput> {
  return api<ClusterSplitOutput>(clusterPath(clusterId, "/split"), {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function reclusterCluster(
  clusterId: string,
): Promise<ClusterReclusterOutput> {
  return api<ClusterReclusterOutput>(clusterPath(clusterId, "/recluster"), {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function runClusterAttribution(
  clusterId: string,
): Promise<ClusterRunAttributionOutput> {
  return api<ClusterRunAttributionOutput>(
    clusterPath(clusterId, "/attribution"),
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function pushClusterToRulePilot(
  clusterId: string,
  idempotencyKey?: string,
): Promise<ClusterPushOutput> {
  return api<ClusterPushOutput>(clusterPath(clusterId, "/push"), {
    method: "POST",
    body: JSON.stringify({}),
    headers: {
      ...(idempotencyKey === undefined
        ? {}
        : { "Idempotency-Key": idempotencyKey }),
    },
  });
}

export function getDashboardSummary(): Promise<GovernanceSummary> {
  return api<GovernanceSummary>("/api/dashboard");
}

export function importCases(input: ImportRequest): Promise<ImportResponse> {
  return api<ImportResponse>("/api/cases/import", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
