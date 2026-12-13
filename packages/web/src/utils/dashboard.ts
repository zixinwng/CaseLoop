/**
 * Governance dashboard projections. The worker returns `snake_case` metrics
 * (design D9); this module maps them to tiles and ordered distribution rows.
 */

export const CLUSTER_STATUS_ORDER = [
  "open",
  "attributed",
  "fixing",
  "verified",
  "closed",
] as const;
export type ClusterStatus = (typeof CLUSTER_STATUS_ORDER)[number];

export const ROOT_CAUSE_ORDER = [
  "tokenization",
  "synonym",
  "recall",
  "ranking",
  "data",
  "frontend",
  "other",
] as const;
export type RootCauseCategory = (typeof ROOT_CAUSE_ORDER)[number];

export const SOURCE_ORDER = [
  "manual",
  "queryjudge",
  "online_signal",
  "feedback",
  "csv_import",
] as const;
export type CaseSource = (typeof SOURCE_ORDER)[number];

export interface GovernanceSummary {
  open_clusters: number;
  total_affected_pv: number;
  clusters_by_status: Record<ClusterStatus, number>;
  root_cause_distribution: Record<RootCauseCategory, number>;
  source_distribution: Record<CaseSource, number>;
  pending_verification: number;
}

export type TileKey =
  | "openClusters"
  | "totalAffectedPv"
  | "pendingVerification";

export interface SummaryTile {
  key: TileKey;
  labelKey: string;
  value: number;
}

export function governanceTiles(summary: GovernanceSummary): SummaryTile[] {
  return [
    {
      key: "openClusters",
      labelKey: "page.dashboard.tiles.openClusters",
      value: summary.open_clusters,
    },
    {
      key: "totalAffectedPv",
      labelKey: "page.dashboard.tiles.totalAffectedPv",
      value: summary.total_affected_pv,
    },
    {
      key: "pendingVerification",
      labelKey: "page.dashboard.tiles.pendingVerification",
      value: summary.pending_verification,
    },
  ];
}

export interface CountRow<K extends string> {
  key: K;
  count: number;
}

export function countRows<K extends string>(
  order: readonly K[],
  counts: Partial<Record<K, number>>,
): CountRow<K>[] {
  return order
    .map((key) => ({ key, count: counts[key] ?? 0 }))
    .filter((row) => row.count > 0);
}

/** Clusters that reached verification still need a human conclusion. */
export function pendingVerificationRows(
  summary: GovernanceSummary,
): CountRow<ClusterStatus>[] {
  return countRows(["fixing", "verified"] as const, summary.clusters_by_status);
}
