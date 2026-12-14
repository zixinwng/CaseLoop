import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CASE_SOURCES,
  CLUSTER_ROOT_CAUSE_CATEGORIES,
  cases,
  clusterHandoffs,
  problemClusters,
  type CaseSource,
  type ClusterRootCauseCategory,
  type ClusterStatus,
} from "../db/schema";
import { resolveSuggestionsFor } from "../cluster/suggestions";
import { defineAction } from "./types";
import { clusterReadPermission } from "./cluster";

/** Governance overview contract (design D9/D14). */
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

const CLUSTER_STATUS_KEYS = [
  "open",
  "attributed",
  "fixing",
  "verified",
  "closed",
] as const satisfies readonly ClusterStatus[];

const input = z.object({});

export const dashboardSummaryAction = defineAction<
  z.infer<typeof input>,
  DashboardSummary
>({
  name: "dashboard.summary",
  description:
    "Governance overview: cluster status, affected PV, root causes and case sources.",
  input,
  permission: clusterReadPermission,
  trustDefault: "auto",
  audit: { entity: "dashboard" },
  handler: async (ctx) => {
    const tenantId = ctx.actor.tenantId;

    const clusterGroups = await ctx.db
      .select({
        status: problemClusters.status,
        count: sql<number>`count(*)`,
        affectedPv: sql<number>`coalesce(sum(${problemClusters.affectedPv}), 0)`,
      })
      .from(problemClusters)
      .where(eq(problemClusters.tenantId, tenantId))
      .groupBy(problemClusters.status);

    const clustersByStatus = Object.fromEntries(
      CLUSTER_STATUS_KEYS.map((status) => [status, 0]),
    ) as Record<ClusterStatus, number>;
    let totalAffectedPv = 0;
    for (const group of clusterGroups) {
      clustersByStatus[group.status] = Number(group.count);
      totalAffectedPv += Number(group.affectedPv);
    }

    const rootGroups = await ctx.db
      .select({
        category: problemClusters.rootCauseCategory,
        count: sql<number>`count(*)`,
      })
      .from(problemClusters)
      .where(eq(problemClusters.tenantId, tenantId))
      .groupBy(problemClusters.rootCauseCategory);

    const rootCauseDistribution = Object.fromEntries(
      CLUSTER_ROOT_CAUSE_CATEGORIES.map((category) => [category, 0]),
    ) as Record<ClusterRootCauseCategory, number>;
    for (const group of rootGroups) {
      if (group.category !== null) {
        rootCauseDistribution[group.category] = Number(group.count);
      }
    }

    const sourceGroups = await ctx.db
      .select({
        source: cases.source,
        count: sql<number>`count(*)`,
      })
      .from(cases)
      .where(eq(cases.tenantId, tenantId))
      .groupBy(cases.source);

    const sourceDistribution = Object.fromEntries(
      CASE_SOURCES.map((source) => [source, 0]),
    ) as Record<CaseSource, number>;
    for (const group of sourceGroups) {
      sourceDistribution[group.source] = Number(group.count);
    }

    const pendingVerification =
      clustersByStatus.fixing + clustersByStatus.verified;

    const [pendingAttribution] = await ctx.db
      .select({ count: sql<number>`count(*)` })
      .from(problemClusters)
      .where(
        and(
          eq(problemClusters.tenantId, tenantId),
          eq(problemClusters.status, "open"),
          sql`${problemClusters.rootCauseCategory} IS NOT NULL`,
        ),
      );

    const suggestionCandidates = await ctx.db
      .select({
        id: problemClusters.id,
        suggestedMergeClusterIdsJson:
          problemClusters.suggestedMergeClusterIdsJson,
      })
      .from(problemClusters)
      .where(
        and(
          eq(problemClusters.tenantId, tenantId),
          sql`${problemClusters.status} <> 'closed'`,
          sql`${problemClusters.suggestedMergeClusterIdsJson} IS NOT NULL`,
          sql`${problemClusters.suggestedMergeClusterIdsJson} <> '[]'`,
        ),
      );
    const resolved = await resolveSuggestionsFor(
      ctx.db,
      tenantId,
      suggestionCandidates,
    );
    const mergeSuggestions = [...resolved.values()].filter(
      (entry) => entry.ids.length > 0,
    ).length;

    const handoffRows = await ctx.db
      .select({
        clusterId: clusterHandoffs.clusterId,
        status: clusterHandoffs.status,
      })
      .from(clusterHandoffs)
      .where(eq(clusterHandoffs.tenantId, tenantId))
      .orderBy(desc(clusterHandoffs.createdAt), sql`rowid desc`);
    const latestHandoff = new Map<string, "sent" | "failed">();
    for (const handoff of handoffRows) {
      if (!latestHandoff.has(handoff.clusterId)) {
        latestHandoff.set(handoff.clusterId, handoff.status);
      }
    }
    const sentIds = [...latestHandoff.entries()]
      .filter(([, status]) => status === "sent")
      .map(([id]) => id);
    const sentClusters =
      sentIds.length === 0
        ? []
        : await ctx.db
            .select({ id: problemClusters.id })
            .from(problemClusters)
            .where(
              and(
                eq(problemClusters.tenantId, tenantId),
                inArray(problemClusters.id, sentIds),
                sql`${problemClusters.linkedRulesetVersion} IS NULL`,
              ),
            );

    return {
      open_clusters: clustersByStatus.open,
      total_affected_pv: totalAffectedPv,
      clusters_by_status: clustersByStatus,
      root_cause_distribution: rootCauseDistribution,
      source_distribution: sourceDistribution,
      pending_verification: pendingVerification,
      pending_attribution_clusters: Number(pendingAttribution?.count ?? 0),
      merge_suggestion_clusters: mergeSuggestions,
      handoff_sent_clusters: sentClusters.length,
    };
  },
});
