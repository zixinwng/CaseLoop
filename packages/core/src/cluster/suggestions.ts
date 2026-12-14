import { and, eq, inArray, ne } from "drizzle-orm";
import type { Database } from "../db/database";
import {
  problemClusters,
  type ClusterStatus,
} from "../db/schema";

/**
 * Structured AI merge suggestions (design D2). Stored as a JSON string array on
 * the cluster, validated lazily on read, and cleaned up when a referenced
 * cluster is closed. The array is always advisory: nothing merges silently.
 */
export const MAX_SUGGESTED_CLUSTERS = 10;

export interface SuggestedClusterSummary {
  cluster_id: string;
  title: string;
  status: ClusterStatus;
  affected_pv: number;
  case_count: number;
}

export function parseSuggestedIds(raw: string | null): string[] {
  if (raw === null || raw.trim() === "") return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
      if (typeof item === "string" && item !== "" && !out.includes(item)) {
        out.push(item);
      }
      if (out.length >= MAX_SUGGESTED_CLUSTERS) break;
    }
    return out;
  } catch {
    // Corrupt advisory data must never fail a cluster read.
    return [];
  }
}

export function serializeSuggestedIds(ids: readonly string[]): string | null {
  const unique = [...new Set(ids.map((id) => id.trim()).filter((id) => id !== ""))];
  return unique.length === 0
    ? null
    : JSON.stringify(unique.slice(0, MAX_SUGGESTED_CLUSTERS));
}

export interface ResolvedSuggestions {
  ids: string[];
  clusters: SuggestedClusterSummary[];
}

/**
 * Resolve suggestion ids for many clusters with one query. A suggestion is
 * valid only when the target exists in the same tenant, is not `closed`, and
 * is not the cluster itself.
 */
export async function resolveSuggestionsFor(
  db: Database,
  tenantId: string,
  rows: readonly { id: string; suggestedMergeClusterIdsJson: string | null }[],
): Promise<Map<string, ResolvedSuggestions>> {
  const out = new Map<string, ResolvedSuggestions>();
  const wanted = new Set<string>();
  for (const row of rows) {
    for (const id of parseSuggestedIds(row.suggestedMergeClusterIdsJson)) {
      if (id !== row.id) wanted.add(id);
    }
  }

  const targets =
    wanted.size === 0
      ? []
      : await db
          .select({
            id: problemClusters.id,
            title: problemClusters.title,
            status: problemClusters.status,
            affectedPv: problemClusters.affectedPv,
            caseCount: problemClusters.caseCount,
          })
          .from(problemClusters)
          .where(
            and(
              eq(problemClusters.tenantId, tenantId),
              inArray(problemClusters.id, [...wanted]),
              ne(problemClusters.status, "closed"),
            ),
          );

  const byId = new Map(
    targets.map((target) => [
      target.id,
      {
        cluster_id: target.id,
        title: target.title,
        status: target.status,
        affected_pv: target.affectedPv,
        case_count: target.caseCount,
      } satisfies SuggestedClusterSummary,
    ]),
  );

  for (const row of rows) {
    const ids: string[] = [];
    const clusters: SuggestedClusterSummary[] = [];
    for (const id of parseSuggestedIds(row.suggestedMergeClusterIdsJson)) {
      if (id === row.id || ids.includes(id)) continue;
      const target = byId.get(id);
      if (target === undefined) continue;
      ids.push(id);
      clusters.push(target);
      if (ids.length >= MAX_SUGGESTED_CLUSTERS) break;
    }
    out.set(row.id, { ids, clusters });
  }
  return out;
}

/**
 * Remove references to now-closed clusters from every other cluster's
 * suggestion array. Storage and read stay consistent; no silent merge.
 */
export async function removeSuggestionReferences(
  db: Database,
  tenantId: string,
  closedClusterIds: readonly string[],
): Promise<void> {
  const closed = new Set(closedClusterIds);
  if (closed.size === 0) return;

  const rows = await db
    .select({
      id: problemClusters.id,
      suggestedMergeClusterIdsJson:
        problemClusters.suggestedMergeClusterIdsJson,
    })
    .from(problemClusters)
    .where(eq(problemClusters.tenantId, tenantId));

  const changes = rows.flatMap((row) => {
    const ids = parseSuggestedIds(row.suggestedMergeClusterIdsJson);
    if (!ids.some((id) => closed.has(id))) return [];
    return [
      {
        id: row.id,
        json: serializeSuggestedIds(ids.filter((id) => !closed.has(id))),
      },
    ];
  });
  if (changes.length === 0) return;

  const now = new Date();
  await db.unitOfWork((tx) =>
    changes.map((change) =>
      tx
        .update(problemClusters)
        .set({
          suggestedMergeClusterIdsJson: change.json,
          updatedAt: now,
        })
        .where(eq(problemClusters.id, change.id)),
    ),
  );
}
