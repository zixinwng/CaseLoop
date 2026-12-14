import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/database";
import {
  auditLogs,
  cases,
  clusterHandoffs,
  problemClusters,
  type ClusterRootCauseCategory,
  type ClusterSignalBucket,
  type ClusterStatus,
} from "../db/schema";
import { allowedClusterTransitions } from "../domain/cluster-machine";
import {
  resolveSuggestionsFor,
  type ResolvedSuggestions,
  type SuggestedClusterSummary,
} from "./suggestions";

/** Contract-shaped cluster read model (`snake_case`, design D10). */
export interface ClusterRepresentativeQuery {
  case_id: string;
  query: string;
  query_hash: string;
  affected_pv: number;
  symptom_tags: string[];
}

export interface ClusterEventDto {
  action: string;
  actor_id: string | null;
  detail: unknown;
  created_at: Date;
}

export interface ClusterHandoffDto {
  handoff_id: string;
  status: "sent" | "failed";
  workbench_url: string | null;
  created_at: Date;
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
  last_handoff: ClusterHandoffDto | null;
  affected_pv: number;
  case_count: number;
  representative_queries: ClusterRepresentativeQuery[];
  linked_ruleset_version: string | null;
  linked_experiment_id: string | null;
  assignee_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface ClusterDetailDto extends ClusterDto {
  events: ClusterEventDto[];
  allowed_transitions: ClusterStatus[];
}

export const REPRESENTATIVE_QUERY_LIMIT = 5;
export const CLUSTER_EVENT_LIMIT = 50;

function parseStringArray(value: string | null): string[] {
  if (value === null) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // Corrupt data degrades to no tags rather than failing the read.
  }
  return [];
}

function parseJson(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/** Top-5 representative Cases per cluster, by `affected_pv DESC`. */
export async function representativeQueriesFor(
  db: Database,
  tenantId: string,
  clusterIds: readonly string[],
): Promise<Map<string, ClusterRepresentativeQuery[]>> {
  const out = new Map<string, ClusterRepresentativeQuery[]>();
  if (clusterIds.length === 0) return out;

  const rows = await db
    .select({
      clusterId: cases.clusterId,
      id: cases.id,
      query: cases.query,
      queryHash: cases.queryHash,
      affectedPv: cases.affectedPv,
      symptomTagsJson: cases.symptomTagsJson,
    })
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        inArray(cases.clusterId, [...clusterIds]),
      ),
    )
    .orderBy(desc(cases.affectedPv), asc(cases.id));

  for (const row of rows) {
    if (row.clusterId === null) continue;
    const list = out.get(row.clusterId) ?? [];
    if (list.length >= REPRESENTATIVE_QUERY_LIMIT) continue;
    list.push({
      case_id: row.id,
      query: row.query,
      query_hash: row.queryHash,
      affected_pv: row.affectedPv,
      symptom_tags: parseStringArray(row.symptomTagsJson),
    });
    out.set(row.clusterId, list);
  }
  return out;
}

/** Audit-derived timeline for the cluster detail page (newest first). */
export async function clusterEventsFor(
  db: Database,
  tenantId: string,
  clusterId: string,
): Promise<ClusterEventDto[]> {
  const rows = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.tenantId, tenantId),
        eq(auditLogs.entity, "cluster"),
        eq(auditLogs.entityId, clusterId),
      ),
    )
    .orderBy(desc(auditLogs.createdAt), sql`rowid desc`)
    .limit(CLUSTER_EVENT_LIMIT);

  return rows.map((row) => ({
    action: row.action,
    actor_id: row.userId,
    detail: parseJson(row.detail),
    created_at: row.createdAt,
  }));
}

/** Latest handoff per cluster (one query, no N+1). */
export async function lastHandoffsFor(
  db: Database,
  tenantId: string,
  clusterIds: readonly string[],
): Promise<Map<string, ClusterHandoffDto>> {
  const out = new Map<string, ClusterHandoffDto>();
  if (clusterIds.length === 0) return out;

  const rows = await db
    .select({
      id: clusterHandoffs.id,
      clusterId: clusterHandoffs.clusterId,
      status: clusterHandoffs.status,
      workbenchUrl: clusterHandoffs.workbenchUrl,
      createdAt: clusterHandoffs.createdAt,
    })
    .from(clusterHandoffs)
    .where(
      and(
        eq(clusterHandoffs.tenantId, tenantId),
        inArray(clusterHandoffs.clusterId, [...clusterIds]),
      ),
    )
    .orderBy(desc(clusterHandoffs.createdAt), sql`rowid desc`);

  for (const row of rows) {
    if (out.has(row.clusterId)) continue;
    out.set(row.clusterId, {
      handoff_id: row.id,
      status: row.status,
      workbench_url: row.workbenchUrl,
      created_at: row.createdAt,
    });
  }
  return out;
}

export function serializeCluster(
  row: typeof problemClusters.$inferSelect,
  representativeQueries: ClusterRepresentativeQuery[] = [],
  extras: {
    suggestions?: ResolvedSuggestions;
    lastHandoff?: ClusterHandoffDto | null;
  } = {},
): ClusterDto {
  const suggestions = extras.suggestions ?? { ids: [], clusters: [] };
  return {
    cluster_id: row.id,
    title: row.title,
    status: row.status,
    signal_bucket: row.signalBucket,
    root_cause_category: row.rootCauseCategory,
    root_cause_summary: row.rootCauseSummary,
    confidence: row.confidence,
    recommendation: row.recommendation,
    suggested_merge_cluster_ids: suggestions.ids,
    suggested_merge_clusters: suggestions.clusters,
    last_handoff: extras.lastHandoff ?? null,
    affected_pv: row.affectedPv,
    case_count: row.caseCount,
    representative_queries: representativeQueries,
    linked_ruleset_version: row.linkedRulesetVersion,
    linked_experiment_id: row.linkedExperimentId,
    assignee_id: row.assigneeId,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export async function serializeClusterDetail(
  db: Database,
  tenantId: string,
  row: typeof problemClusters.$inferSelect,
): Promise<ClusterDetailDto> {
  const [representatives, events, suggestions, handoffs] = await Promise.all([
    representativeQueriesFor(db, tenantId, [row.id]),
    clusterEventsFor(db, tenantId, row.id),
    resolveSuggestionsFor(db, tenantId, [row]),
    lastHandoffsFor(db, tenantId, [row.id]),
  ]);
  return {
    ...serializeCluster(row, representatives.get(row.id) ?? [], {
      suggestions: suggestions.get(row.id),
      lastHandoff: handoffs.get(row.id) ?? null,
    }),
    events,
    allowed_transitions: allowedClusterTransitions(row.status),
  };
}
