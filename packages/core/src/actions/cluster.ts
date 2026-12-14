import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database";
import {
  CASE_SOURCES,
  CLUSTER_ROOT_CAUSE_CATEGORIES,
  problemClusters,
  type ClusterStatus,
} from "../db/schema";
import { findCluster } from "../cluster/assignment";
import {
  mergeClusters,
  reclusterCluster,
  splitCluster,
} from "../cluster/operations";
import {
  lastHandoffsFor,
  representativeQueriesFor,
  serializeCluster,
  serializeClusterDetail,
  type ClusterDetailDto,
  type ClusterDto,
} from "../cluster/read";
import {
  MAX_SUGGESTED_CLUSTERS,
  parseSuggestedIds,
  removeSuggestionReferences,
  resolveSuggestionsFor,
  serializeSuggestedIds,
} from "../cluster/suggestions";
import { maybeEnqueueClusterAttribution } from "../cluster/attribution";
import { pushClusterToRulePilot } from "../cluster/handoff";
import { writeAuditLog } from "../audit/log";
import {
  assertClusterTransition,
  InvalidClusterTransition,
} from "../domain/cluster-machine";
import {
  assertActiveAssignee,
  experimentIdSchema,
  rulesetVersionSchema,
} from "../domain/linkage";
import { ActionError, defineAction, type Permission } from "./types";

export const CLUSTER_STATUSES = [
  "open",
  "attributed",
  "fixing",
  "verified",
  "closed",
] as const satisfies readonly ClusterStatus[];

export const CLUSTER_SIGNAL_BUCKETS = [
  "zero_result",
  "low_relevance",
  "low_ctr",
  "feedback",
  "mixed",
] as const;

export const clusterReadPermission: Permission = {
  kind: "role",
  roles: ["tenant_admin", "member", "viewer"],
};

export const clusterWritePermission: Permission = {
  kind: "role",
  roles: ["tenant_admin", "member"],
};

const clusterIdSchema = z.string().trim().min(1).max(200);

export const CLUSTER_ATTENTION_FILTERS = [
  "pending_attribution",
  "merge_suggestion",
  "handoff_sent",
] as const;

export type ClusterAttentionFilter = (typeof CLUSTER_ATTENTION_FILTERS)[number];

const listInput = z.object({
  status: z.string().trim().min(1).max(200).optional(),
  root_cause_category: z.enum(CLUSTER_ROOT_CAUSE_CATEGORIES).optional(),
  signal_bucket: z.enum(CLUSTER_SIGNAL_BUCKETS).optional(),
  source: z.enum(CASE_SOURCES).optional(),
  assignee_id: z.string().trim().min(1).max(200).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  attention: z.string().trim().min(1).max(200).optional(),
  sort: z.string().trim().optional(),
  limit: z.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});

const getInput = z.object({ cluster_id: clusterIdSchema });

const updateInput = z.object({
  cluster_id: clusterIdSchema,
  title: z.string().trim().min(1).max(200).optional(),
  assignee_id: z.string().trim().min(1).max(200).nullable().optional(),
  linked_ruleset_version: rulesetVersionSchema.nullable().optional(),
  linked_experiment_id: experimentIdSchema.nullable().optional(),
  root_cause_category: z
    .enum(CLUSTER_ROOT_CAUSE_CATEGORIES)
    .nullable()
    .optional(),
  root_cause_summary: z.string().trim().min(1).max(2_000).nullable().optional(),
  confidence: z.number().int().min(0).max(100).nullable().optional(),
  recommendation: z.string().trim().min(1).max(2_000).nullable().optional(),
  suggested_merge_cluster_ids: z
    .array(clusterIdSchema)
    .max(MAX_SUGGESTED_CLUSTERS)
    .nullable()
    .optional(),
  status: z.enum(CLUSTER_STATUSES).optional(),
});

const mergeInput = z.object({
  cluster_ids: z.array(clusterIdSchema).min(1).max(100),
  target_cluster_id: clusterIdSchema.optional(),
});

const splitInput = z.object({
  cluster_id: clusterIdSchema,
  case_ids: z.array(clusterIdSchema).min(1).max(500),
  target_cluster_id: clusterIdSchema.optional(),
  title: z.string().trim().min(1).max(200).optional(),
});

const reclusterInput = z.object({ cluster_id: clusterIdSchema });

export interface ClusterListOutput {
  clusters: ClusterDto[];
  next_cursor: string | null;
}

export interface ClusterMergeOutput {
  target_cluster_id: string;
  source_cluster_ids: string[];
  moved_cases: number;
  cluster: ClusterDetailDto;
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

function parseStatusList(raw: string | undefined): ClusterStatus[] | undefined {
  if (raw === undefined) return undefined;
  const values = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  const allowed = new Set<string>(CLUSTER_STATUSES);
  if (values.length === 0 || values.some((value) => !allowed.has(value))) {
    throw new ActionError(422, "invalid_params");
  }
  return values as ClusterStatus[];
}

function cursorCondition(cursor: string): SQL {
  const separator = cursor.indexOf(":");
  const affectedPv = Number(cursor.slice(0, separator));
  const id = cursor.slice(separator + 1);
  if (
    separator <= 0 ||
    id === "" ||
    !Number.isInteger(affectedPv) ||
    affectedPv < 0
  ) {
    throw new ActionError(422, "invalid_params");
  }
  return or(
    lt(problemClusters.affectedPv, affectedPv),
    and(
      eq(problemClusters.affectedPv, affectedPv),
      gt(problemClusters.id, id),
    ),
  ) as SQL;
}

function parseAttentionList(
  raw: string | undefined,
): ClusterAttentionFilter[] | undefined {
  if (raw === undefined) return undefined;
  const values = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  const allowed = new Set<string>(CLUSTER_ATTENTION_FILTERS);
  if (values.length === 0 || values.some((value) => !allowed.has(value))) {
    throw new ActionError(422, "invalid_params");
  }
  return values as ClusterAttentionFilter[];
}

function attentionCondition(
  tenantId: string,
  attention: ClusterAttentionFilter,
): SQL {
  if (attention === "pending_attribution") {
    return and(
      eq(problemClusters.status, "open"),
      sql`${problemClusters.rootCauseCategory} IS NOT NULL`,
    ) as SQL;
  }
  if (attention === "merge_suggestion") {
    // Coarse SQL filter; stale ids are dropped by the read model.
    return and(
      ne(problemClusters.status, "closed"),
      sql`${problemClusters.suggestedMergeClusterIdsJson} IS NOT NULL`,
      sql`${problemClusters.suggestedMergeClusterIdsJson} <> '[]'`,
    ) as SQL;
  }
  return sql`(${problemClusters.linkedRulesetVersion} IS NULL AND EXISTS (
    SELECT 1 FROM cluster_handoffs h
    WHERE h.tenant_id = ${tenantId}
      AND h.cluster_id = ${problemClusters.id}
      AND h.status = 'sent'
  ))`;
}

async function validateSuggestions(
  db: Database,
  tenantId: string,
  clusterId: string,
  ids: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  if (unique.includes(clusterId)) throw new ActionError(422, "invalid_params");

  const rows = await db
    .select({ id: problemClusters.id, status: problemClusters.status })
    .from(problemClusters)
    .where(
      and(
        eq(problemClusters.tenantId, tenantId),
        inArray(problemClusters.id, unique),
      ),
    );
  const allowed = new Set(
    rows.filter((row) => row.status !== "closed").map((row) => row.id),
  );
  if (unique.some((id) => !allowed.has(id))) {
    throw new ActionError(422, "invalid_params");
  }
  return unique;
}

function sourceCondition(tenantId: string, source: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM cases c
    WHERE c.cluster_id = problem_clusters.id
      AND c.tenant_id = ${tenantId}
      AND c.source = ${source}
  )`;
}

function textCondition(tenantId: string, query: string): SQL {
  const pattern = `%${query}%`;
  return sql`(
    problem_clusters.title LIKE ${pattern}
    OR EXISTS (
      SELECT 1 FROM cases c
      WHERE c.cluster_id = problem_clusters.id
        AND c.tenant_id = ${tenantId}
        AND c.query LIKE ${pattern}
    )
  )`;
}

async function detailFor(
  db: Database,
  tenantId: string,
  clusterId: string,
): Promise<ClusterDetailDto> {
  const row = await findCluster(db, tenantId, clusterId);
  if (row === undefined) throw new ActionError(404, "not_found");
  return serializeClusterDetail(db, tenantId, row);
}

export const listClustersAction = defineAction<
  z.infer<typeof listInput>,
  ClusterListOutput
>({
  name: "cluster.list",
  description:
    "List problem clusters in the current tenant, ordered by affected PV.",
  input: listInput,
  permission: clusterReadPermission,
  trustDefault: "auto",
  audit: { entity: "cluster" },
  handler: async (ctx, input) => {
    if (input.sort !== undefined && input.sort !== "affected_pv_desc") {
      throw new ActionError(422, "invalid_params");
    }

    const statuses = parseStatusList(input.status);
    const attention = parseAttentionList(input.attention);
    const conditions: SQL[] = [eq(problemClusters.tenantId, ctx.actor.tenantId)];
    if (statuses !== undefined) {
      conditions.push(inArray(problemClusters.status, statuses));
    }
    if (input.root_cause_category !== undefined) {
      conditions.push(
        eq(problemClusters.rootCauseCategory, input.root_cause_category),
      );
    }
    if (input.signal_bucket !== undefined) {
      conditions.push(eq(problemClusters.signalBucket, input.signal_bucket));
    }
    if (input.assignee_id !== undefined) {
      conditions.push(eq(problemClusters.assigneeId, input.assignee_id));
    }
    if (input.source !== undefined) {
      conditions.push(sourceCondition(ctx.actor.tenantId, input.source));
    }
    if (input.q !== undefined) {
      conditions.push(textCondition(ctx.actor.tenantId, input.q));
    }
    for (const filter of attention ?? []) {
      conditions.push(attentionCondition(ctx.actor.tenantId, filter));
    }
    if (input.cursor !== undefined) {
      conditions.push(cursorCondition(input.cursor));
    }

    const rows = await ctx.db
      .select()
      .from(problemClusters)
      .where(and(...conditions))
      .orderBy(desc(problemClusters.affectedPv), asc(problemClusters.id))
      .limit(input.limit + 1);

    const page = rows.slice(0, input.limit);
    const pageIds = page.map((row) => row.id);
    const [representatives, suggestions, handoffs] = await Promise.all([
      representativeQueriesFor(ctx.db, ctx.actor.tenantId, pageIds),
      resolveSuggestionsFor(ctx.db, ctx.actor.tenantId, page),
      lastHandoffsFor(ctx.db, ctx.actor.tenantId, pageIds),
    ]);
    const last = page[page.length - 1];

    return {
      clusters: page.map((row) =>
        serializeCluster(row, representatives.get(row.id) ?? [], {
          suggestions: suggestions.get(row.id),
          lastHandoff: handoffs.get(row.id) ?? null,
        }),
      ),
      next_cursor:
        rows.length > input.limit && last !== undefined
          ? `${last.affectedPv}:${last.id}`
          : null,
    };
  },
});

export const getClusterAction = defineAction<
  z.infer<typeof getInput>,
  ClusterDetailDto
>({
  name: "cluster.get",
  description:
    "Get one problem cluster with representative queries, events and allowed transitions.",
  input: getInput,
  permission: clusterReadPermission,
  trustDefault: "auto",
  audit: { entity: "cluster", entityId: (out) => out.cluster_id },
  handler: (ctx, input) =>
    detailFor(ctx.db, ctx.actor.tenantId, input.cluster_id),
});

export const updateClusterAction = defineAction<
  z.infer<typeof updateInput>,
  ClusterDetailDto
>({
  name: "cluster.update",
  description:
    "Update a cluster's title, owner, linkage, root cause or status.",
  input: updateInput,
  permission: clusterWritePermission,
  trustDefault: "auto",
  audit: { entity: "cluster", entityId: (out) => out.cluster_id },
  handler: async (ctx, input) => {
    const row = await findCluster(
      ctx.db,
      ctx.actor.tenantId,
      input.cluster_id,
    );
    if (row === undefined) throw new ActionError(404, "not_found");

    // Rejecting an AI attribution returns the cluster to `open` and clears the
    // whole proposal (root cause, confidence, recommendation, suggestions).
    const rejecting =
      input.status === "open" && row.status !== "open" && row.status !== "closed";

    const changes: Record<string, unknown> = {};
    if (input.title !== undefined) changes.title = input.title;
    if (input.assignee_id !== undefined) {
      if (input.assignee_id !== null) {
        await assertActiveAssignee(
          ctx.db,
          ctx.actor.tenantId,
          input.assignee_id,
        );
      }
      changes.assigneeId = input.assignee_id;
    }
    if (input.linked_ruleset_version !== undefined) {
      changes.linkedRulesetVersion = input.linked_ruleset_version;
    }
    if (input.linked_experiment_id !== undefined) {
      changes.linkedExperimentId = input.linked_experiment_id;
    }
    if (input.root_cause_category !== undefined) {
      changes.rootCauseCategory = input.root_cause_category;
    }
    if (input.root_cause_summary !== undefined) {
      changes.rootCauseSummary = input.root_cause_summary;
    }
    if (input.confidence !== undefined) changes.confidence = input.confidence;
    if (input.recommendation !== undefined) {
      changes.recommendation = input.recommendation;
    }
    if (input.suggested_merge_cluster_ids !== undefined) {
      const ids =
        input.suggested_merge_cluster_ids === null
          ? []
          : await validateSuggestions(
              ctx.db,
              ctx.actor.tenantId,
              row.id,
              input.suggested_merge_cluster_ids,
            );
      changes.suggestedMergeClusterIdsJson = serializeSuggestedIds(ids);
    }
    if (rejecting) {
      changes.rootCauseCategory = null;
      changes.rootCauseSummary = null;
      changes.confidence = null;
      changes.recommendation = null;
      changes.suggestedMergeClusterIdsJson = null;
    }
    if (input.status !== undefined && input.status !== row.status) {
      try {
        assertClusterTransition(row.status, input.status);
      } catch (error) {
        if (error instanceof InvalidClusterTransition) {
          throw new ActionError(409, "invalid_transition");
        }
        throw error;
      }
      changes.status = input.status;
    }

    if (Object.keys(changes).length === 0) {
      throw new ActionError(422, "invalid_params");
    }

    await ctx.db
      .update(problemClusters)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(problemClusters.id, row.id));

    if (input.status === "closed" && row.status !== "closed") {
      await removeSuggestionReferences(ctx.db, ctx.actor.tenantId, [row.id]);
    }

    if (rejecting) {
      await writeAuditLog(ctx.db, {
        tenantId: ctx.actor.tenantId,
        userId: ctx.actor.userId,
        action: "cluster.attribution_rejected",
        entity: "cluster",
        entityId: row.id,
        detail: {
          previous: {
            rootCauseCategory: row.rootCauseCategory,
            rootCauseSummary: row.rootCauseSummary,
            confidence: row.confidence,
            recommendation: row.recommendation,
            suggestedMergeClusterIds: parseSuggestedIds(
              row.suggestedMergeClusterIdsJson,
            ),
          },
        },
      });
    }

    return detailFor(ctx.db, ctx.actor.tenantId, row.id);
  },
});

export const mergeClustersAction = defineAction<
  z.infer<typeof mergeInput>,
  ClusterMergeOutput
>({
  name: "cluster.merge",
  description: "Merge two or more problem clusters into one target cluster.",
  input: mergeInput,
  permission: clusterWritePermission,
  trustDefault: "auto",
  audit: { entity: "cluster", entityId: (out) => out.target_cluster_id },
  handler: async (ctx, input) => {
    const distinct = [...new Set(input.cluster_ids)];
    if (distinct.length < 2) throw new ActionError(422, "invalid_params");

    const result = await mergeClusters(
      { db: ctx.db, services: ctx.services, fetchFn: ctx.fetchFn },
      ctx.actor.tenantId,
      {
        clusterIds: distinct,
        ...(input.target_cluster_id === undefined
          ? {}
          : { targetClusterId: input.target_cluster_id }),
      },
    );

    const detail = await serializeClusterDetail(
      ctx.db,
      ctx.actor.tenantId,
      result.target,
    );
    return {
      target_cluster_id: result.target.id,
      source_cluster_ids: result.sourceClusterIds,
      moved_cases: result.movedCases,
      cluster: detail,
    };
  },
});

export const splitClusterAction = defineAction<
  z.infer<typeof splitInput>,
  ClusterSplitOutput
>({
  name: "cluster.split",
  description:
    "Move selected cases from a cluster into a new cluster or an existing target.",
  input: splitInput,
  permission: clusterWritePermission,
  trustDefault: "auto",
  audit: { entity: "cluster", entityId: (out) => out.cluster_id },
  handler: async (ctx, input) => {
    const result = await splitCluster(
      { db: ctx.db, services: ctx.services, fetchFn: ctx.fetchFn },
      ctx.actor.tenantId,
      {
        clusterId: input.cluster_id,
        caseIds: input.case_ids,
        ...(input.target_cluster_id === undefined
          ? {}
          : { targetClusterId: input.target_cluster_id }),
        ...(input.title === undefined ? {} : { title: input.title }),
      },
    );
    return {
      cluster_id: result.clusterId,
      ...(result.createdClusterId === undefined
        ? {}
        : { created_cluster_id: result.createdClusterId }),
      moved_cases: result.movedCases,
    };
  },
});

const runAttributionInput = z.object({ cluster_id: clusterIdSchema });

export interface ClusterRunAttributionOutput {
  enqueued: boolean;
}

/**
 * Force one L3 pass regardless of the automatic threshold. A closed cluster
 * is rejected; a missing queue degrades to `{ enqueued: false }` without
 * mutating the cluster.
 */
export const runClusterAttributionAction = defineAction<
  z.infer<typeof runAttributionInput>,
  ClusterRunAttributionOutput
>({
  name: "cluster.runAttribution",
  description:
    "Force one cluster-level AI root-cause attribution pass for a cluster.",
  input: runAttributionInput,
  permission: clusterWritePermission,
  trustDefault: "auto",
  audit: { entity: "cluster", entityId: (_out, input) => input.cluster_id },
  handler: async (ctx, input) => {
    const row = await findCluster(ctx.db, ctx.actor.tenantId, input.cluster_id);
    if (row === undefined) throw new ActionError(404, "not_found");
    if (row.status === "closed") {
      throw new ActionError(409, "invalid_transition");
    }
    const enqueued = await maybeEnqueueClusterAttribution(
      ctx.services,
      ctx.actor.tenantId,
      row.id,
      row.caseCount,
      row.status,
      { force: true },
    );
    return { enqueued };
  },
});

const pushInput = z.object({
  cluster_id: clusterIdSchema,
  idempotency_key: z.string().trim().min(1).max(128).optional(),
});

export const pushClusterAction = defineAction<
  z.infer<typeof pushInput>,
  import("../cluster/handoff").ClusterHandoffOutput
>({
  name: "cluster.pushToRulePilot",
  description:
    "Send a signed cluster context and AI recommendation to RulePilot.",
  input: pushInput,
  permission: clusterWritePermission,
  trustDefault: "auto",
  audit: {
    entity: "cluster",
    entityId: (out) => out.cluster_id,
  },
  handler: (ctx, input) =>
    pushClusterToRulePilot(
      {
        db: ctx.db,
        services: ctx.services,
        fetchFn: ctx.fetchFn,
      },
      ctx.actor.tenantId,
      input.cluster_id,
      {
        requestedBy: ctx.actor.userId,
        ...(input.idempotency_key === undefined
          ? {}
          : { idempotencyKey: input.idempotency_key }),
      },
    ),
});

export const reclusterAction = defineAction<
  z.infer<typeof reclusterInput>,
  ClusterReclusterOutput
>({
  name: "cluster.recluster",
  description:
    "Recompute a cluster's centroid and re-run L2 assignment for its cases.",
  input: reclusterInput,
  permission: clusterWritePermission,
  trustDefault: "auto",
  audit: { entity: "cluster", entityId: (out) => out.cluster_id },
  handler: async (ctx, input) => {
    const result = await reclusterCluster(
      { db: ctx.db, services: ctx.services, fetchFn: ctx.fetchFn },
      ctx.actor.tenantId,
      input.cluster_id,
    );
    return {
      cluster_id: result.clusterId,
      moved_cases: result.movedCases,
      processed: result.processed,
      truncated: result.truncated,
      moved_to_cluster_ids: result.movedToClusterIds,
    };
  },
});
