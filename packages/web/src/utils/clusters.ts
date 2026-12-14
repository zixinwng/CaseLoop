/**
 * Pure helpers shared by the cluster workbench. Keeping sorting, selection and
 * badge derivation here makes the list/detail pages thin and testable without
 * mounting Vue components.
 */

export const CLUSTER_STATUSES = [
  "open",
  "attributed",
  "fixing",
  "verified",
  "closed",
] as const;
export type ClusterStatus = (typeof CLUSTER_STATUSES)[number];

export const ROOT_CAUSE_CATEGORIES = [
  "tokenization",
  "synonym",
  "recall",
  "ranking",
  "data",
  "frontend",
  "other",
] as const;
export type RootCauseCategory = (typeof ROOT_CAUSE_CATEGORIES)[number];

export const SIGNAL_BUCKETS = [
  "zero_result",
  "low_relevance",
  "low_ctr",
  "feedback",
  "mixed",
] as const;
export type SignalBucket = (typeof SIGNAL_BUCKETS)[number];

export const CASE_SOURCES = [
  "manual",
  "queryjudge",
  "online_signal",
  "feedback",
  "csv_import",
] as const;
export type CaseSource = (typeof CASE_SOURCES)[number];

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface SuggestedClusterLike {
  cluster_id: string;
  title: string;
  status: ClusterStatus;
  affected_pv: number;
  case_count: number;
}

export interface ClusterLike {
  cluster_id: string;
  title: string;
  status: ClusterStatus;
  signal_bucket: SignalBucket;
  root_cause_category: RootCauseCategory | null;
  recommendation?: string | null;
  suggested_merge_cluster_ids?: string[];
  suggested_merge_clusters?: SuggestedClusterLike[];
  affected_pv: number;
  case_count: number;
  assignee_id: string | null;
  linked_ruleset_version: string | null;
  linked_experiment_id: string | null;
}

export type ClusterAttentionTab = "pending" | "merge" | "all";

export const ATTENTION_BY_TAB: Record<
  ClusterAttentionTab,
  "pending_attribution" | "merge_suggestion" | undefined
> = {
  pending: "pending_attribution",
  merge: "merge_suggestion",
  all: undefined,
};

export function attentionTabFromQuery(
  value: string | undefined,
): ClusterAttentionTab {
  if (value === "merge_suggestion") return "merge";
  if (value === "pending_attribution") return "pending";
  return value === "handoff_sent" ? "all" : "all";
}

export function suggestedClusters<T extends ClusterLike>(
  cluster: T,
): SuggestedClusterLike[] {
  return cluster.suggested_merge_clusters ?? [];
}

export function visibleSuggestionChips<T extends ClusterLike>(
  cluster: T,
  limit = 2,
): { visible: SuggestedClusterLike[]; overflow: number } {
  const all = suggestedClusters(cluster);
  return {
    visible: all.slice(0, limit),
    overflow: Math.max(0, all.length - limit),
  };
}

export function recommendationSummary(
  cluster: ClusterLike,
  maxLength = 72,
): string {
  const text = (cluster.recommendation ?? "").trim();
  if (text === "") return "";
  return text.length <= maxLength
    ? text
    : `${text.slice(0, maxLength - 1)}…`;
}

export interface LinkageBadge {
  kind: "ruleset" | "experiment";
  value: string;
}

const STATUS_TONES: Record<ClusterStatus, Tone> = {
  open: "accent",
  attributed: "warning",
  fixing: "accent",
  verified: "success",
  closed: "success",
};

export function statusTone(status: ClusterStatus): Tone {
  return STATUS_TONES[status];
}

export function rootCauseLabelKey(category: RootCauseCategory): string {
  return `case.rootCause.${category}`;
}

export function signalBucketLabelKey(bucket: SignalBucket): string {
  return `case.signalBucket.${bucket}`;
}

/** Default ordering is `affected_pv DESC`; ties fall back to the id. */
export function sortClustersByAffectedPv<T extends ClusterLike>(
  clusters: readonly T[],
): T[] {
  return [...clusters].sort((left, right) => {
    if (right.affected_pv !== left.affected_pv) {
      return right.affected_pv - left.affected_pv;
    }
    return left.cluster_id.localeCompare(right.cluster_id);
  });
}

export function toggleClusterSelection(
  selected: readonly string[],
  clusterId: string,
): string[] {
  return selected.includes(clusterId)
    ? selected.filter((id) => id !== clusterId)
    : [...selected, clusterId];
}

export function canMerge(selected: readonly string[]): boolean {
  return new Set(selected).size >= 2;
}

/**
 * Merge defaults to the highest `affected_pv` candidate; ties go to the
 * lexicographically smallest id so the choice is deterministic.
 */
export function mergeTarget<T extends ClusterLike>(
  clusters: readonly T[],
): T | null {
  if (clusters.length === 0) return null;
  return sortClustersByAffectedPv(clusters)[0] ?? null;
}

export interface MergeConfirmation {
  targetId: string | null;
  sourceIds: string[];
  missingIds: string[];
}

export function buildMergeConfirmation(
  clusters: readonly ClusterLike[],
  selectedIds: readonly string[],
): MergeConfirmation {
  const byId = new Map(clusters.map((cluster) => [cluster.cluster_id, cluster]));
  const selected = selectedIds
    .map((id) => byId.get(id))
    .filter((cluster): cluster is ClusterLike => cluster !== undefined);
  const target = mergeTarget(selected);
  const missingIds = selectedIds.filter((id) => !byId.has(id));

  return {
    targetId: target?.cluster_id ?? null,
    sourceIds: selected
      .filter((cluster) => cluster.cluster_id !== target?.cluster_id)
      .map((cluster) => cluster.cluster_id),
    missingIds,
  };
}

export function isReadOnly(role: string | null): boolean {
  return role === "viewer";
}

export function linkageBadges(cluster: ClusterLike): LinkageBadge[] {
  const badges: LinkageBadge[] = [];
  if (cluster.linked_ruleset_version !== null) {
    badges.push({ kind: "ruleset", value: cluster.linked_ruleset_version });
  }
  if (cluster.linked_experiment_id !== null) {
    badges.push({ kind: "experiment", value: cluster.linked_experiment_id });
  }
  return badges;
}
