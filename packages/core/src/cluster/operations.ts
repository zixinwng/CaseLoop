import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/database";
import {
  cases,
  problemClusters,
  type ClusterSignalBucket,
} from "../db/schema";
import { furthestClusterStatus } from "../domain/cluster-machine";
import { ActionError } from "../errors";
import { normalizeQuery } from "../domain/query-hash";
import {
  createCluster,
  findCluster,
  recomputeCluster,
  assignCaseToBestCluster,
  type ClusterDeps,
} from "./assignment";
import {
  parseCentroid,
  serializeCentroid,
  tryEmbedText,
} from "./embedding";
import { resolveProviderConfig } from "./provider";
import { signalBucketFor } from "./rules";
import { maybeEnqueueClusterAttribution } from "./attribution";
import { removeSuggestionReferences } from "./suggestions";

/**
 * Cluster merge / split / recluster transactions (design D7). Aggregates are
 * always recomputed from member Cases; source clusters are closed, never
 * deleted, so external references keep resolving.
 */

export const MAX_RECLUSTER_CASES = 500;
const MAX_CENTROID_SAMPLES = 50;

type ClusterRow = typeof problemClusters.$inferSelect;

export interface MergeClustersInput {
  clusterIds: string[];
  targetClusterId?: string;
}

export interface MergeClustersResult {
  target: ClusterRow;
  movedCases: number;
  sourceClusterIds: string[];
}

export async function mergeClusters(
  deps: ClusterDeps,
  tenantId: string,
  input: MergeClustersInput,
): Promise<MergeClustersResult> {
  const clusterIds = [...new Set(input.clusterIds)];
  const rows = await deps.db
    .select()
    .from(problemClusters)
    .where(
      and(
        eq(problemClusters.tenantId, tenantId),
        inArray(problemClusters.id, clusterIds),
      ),
    );
  if (rows.length !== clusterIds.length) {
    // A foreign or missing id is indistinguishable from a missing one.
    throw new ActionError(404, "not_found");
  }

  const target =
    input.targetClusterId === undefined
      ? [...rows].sort(
          (left, right) =>
            right.affectedPv - left.affectedPv ||
            left.id.localeCompare(right.id),
        )[0]!
      : rows.find((row) => row.id === input.targetClusterId);
  if (target === undefined) throw new ActionError(404, "not_found");

  const sourceIds = clusterIds.filter((id) => id !== target.id);
  const status = furthestClusterStatus(rows.map((row) => row.status));
  const now = new Date();

  const [moveResult] = await deps.db.unitOfWork((tx) => [
    tx
      .update(cases)
      .set({ clusterId: target.id, updatedAt: now })
      .where(
        and(
          eq(cases.tenantId, tenantId),
          inArray(cases.clusterId, sourceIds),
        ),
      ),
    ...sourceIds.map((id) =>
      tx
        .update(problemClusters)
        .set({ status: "closed", updatedAt: now })
        .where(eq(problemClusters.id, id)),
    ),
    tx
      .update(problemClusters)
      .set({ status, updatedAt: now })
      .where(eq(problemClusters.id, target.id)),
  ]);

  await recomputeCluster(deps.db, tenantId, target.id);
  for (const id of sourceIds) {
    await recomputeCluster(deps.db, tenantId, id);
  }
  // Source clusters are now closed: drop dangling AI merge suggestions.
  await removeSuggestionReferences(deps.db, tenantId, sourceIds);

  const updated = await findCluster(deps.db, tenantId, target.id);
  if (updated === undefined) throw new ActionError(404, "not_found");
  return {
    target: updated,
    movedCases: moveResult?.changes ?? 0,
    sourceClusterIds: sourceIds,
  };
}

export interface SplitClusterInput {
  clusterId: string;
  caseIds: string[];
  targetClusterId?: string;
  title?: string;
}

export interface SplitClusterResult {
  clusterId: string;
  createdClusterId?: string;
  movedCases: number;
}

export async function splitCluster(
  deps: ClusterDeps,
  tenantId: string,
  input: SplitClusterInput,
): Promise<SplitClusterResult> {
  const source = await findCluster(deps.db, tenantId, input.clusterId);
  if (source === undefined) throw new ActionError(404, "not_found");

  const caseIds = [...new Set(input.caseIds)];
  const members = await deps.db
    .select()
    .from(cases)
    .where(
      and(eq(cases.tenantId, tenantId), inArray(cases.id, caseIds)),
    );
  if (
    members.length !== caseIds.length ||
    members.some((row) => row.clusterId !== source.id)
  ) {
    throw new ActionError(422, "invalid_params");
  }

  let target: ClusterRow;
  let createdClusterId: string | undefined;
  if (input.targetClusterId !== undefined) {
    if (input.targetClusterId === source.id) {
      throw new ActionError(422, "invalid_params");
    }
    const existing = await findCluster(
      deps.db,
      tenantId,
      input.targetClusterId,
    );
    if (existing === undefined) throw new ActionError(404, "not_found");
    target = existing;
  } else {
      const buckets = new Set<ClusterSignalBucket>(
      members.map((row) => signalBucketFor(row.signalType)),
    );
    createdClusterId = (
      await createCluster(deps, {
        tenantId,
        signalBucket: buckets.size === 1 ? [...buckets][0]! : "mixed",
        query: members[0]!.query,
        ...(input.title === undefined ? {} : { title: input.title }),
      })
    ).id;
    const created = await findCluster(deps.db, tenantId, createdClusterId);
    if (created === undefined) throw new ActionError(404, "not_found");
    target = created;
  }

  const now = new Date();
  await deps.db.unitOfWork((tx) => [
    tx
      .update(cases)
      .set({ clusterId: target.id, updatedAt: now })
      .where(
        and(eq(cases.tenantId, tenantId), inArray(cases.id, caseIds)),
      ),
  ]);

  await recomputeCluster(deps.db, tenantId, source.id);
  await recomputeCluster(deps.db, tenantId, target.id);

  return {
    clusterId: target.id,
    ...(createdClusterId === undefined ? {} : { createdClusterId }),
    movedCases: caseIds.length,
  };
}

export interface ReclusterResult {
  clusterId: string;
  movedCases: number;
  processed: number;
  truncated: boolean;
  movedToClusterIds: string[];
}

/** Best-effort centroid refresh from up to 50 member queries. */
async function recomputeCentroid(
  deps: ClusterDeps,
  tenantId: string,
  cluster: ClusterRow,
): Promise<void> {
  const provider = await resolveProviderConfig(
    deps.db,
    deps.services,
    tenantId,
    "embedding",
  );
  if (provider === null) return;

  const members = await deps.db
    .select({ query: cases.query })
    .from(cases)
    .where(
      and(eq(cases.tenantId, tenantId), eq(cases.clusterId, cluster.id)),
    )
    .orderBy(desc(cases.affectedPv), asc(cases.id))
    .limit(MAX_CENTROID_SAMPLES);
  if (members.length === 0) return;

  const vectors: number[][] = [];
  let model: string | null = null;
  let dim = 0;
  for (const member of members) {
    const embedded = await tryEmbedText(
      {
        fetchFn: deps.fetchFn ?? fetch,
        ...(deps.services.ai === undefined ? {} : { ai: deps.services.ai }),
      },
      provider,
      normalizeQuery(member.query),
    );
    if (embedded === null) continue;
    if (model === null) {
      model = embedded.model;
      dim = embedded.dim;
    }
    if (embedded.model !== model || embedded.dim !== dim) continue;
    vectors.push(embedded.vector);
  }
  if (vectors.length === 0 || model === null) return;

  const sum = new Array<number>(dim).fill(0);
  for (const vector of vectors) {
    for (let index = 0; index < dim; index += 1) {
      sum[index] = (sum[index] ?? 0) + (vector[index] ?? 0);
    }
  }
  const norm = Math.sqrt(sum.reduce((acc, value) => acc + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) return;
  const centroid = sum.map((value) => value / norm);

  // Preserve the stored dimension when the provider changed underneath us.
  const existing = parseCentroid(cluster.centroidEmbeddingJson);
  if (existing !== null && existing.dim !== dim) return;
  await deps.db
    .update(problemClusters)
    .set({
      centroidEmbeddingJson: serializeCentroid({ model, dim, vector: centroid }),
      updatedAt: new Date(),
    })
    .where(eq(problemClusters.id, cluster.id));
}

export async function reclusterCluster(
  deps: ClusterDeps,
  tenantId: string,
  clusterId: string,
): Promise<ReclusterResult> {
  const cluster = await findCluster(deps.db, tenantId, clusterId);
  if (cluster === undefined) throw new ActionError(404, "not_found");

  const members = await deps.db
    .select()
    .from(cases)
    .where(
      and(eq(cases.tenantId, tenantId), eq(cases.clusterId, clusterId)),
    )
    .orderBy(desc(cases.affectedPv), asc(cases.id))
    .limit(MAX_RECLUSTER_CASES);

  await recomputeCentroid(deps, tenantId, cluster);

  let movedCases = 0;
  const movedTo = new Set<string>();
  for (const member of members) {
    const targetId = await assignCaseToBestCluster(deps, {
      tenantId,
      caseId: member.id,
      query: member.query,
      signalType: member.signalType,
      force: true,
    });
    if (targetId !== null && targetId !== clusterId) {
      movedCases += 1;
      movedTo.add(targetId);
    }
  }

  const refreshed = await findCluster(deps.db, tenantId, clusterId);
  if (refreshed !== undefined) {
    await maybeEnqueueClusterAttribution(
      deps.services,
      tenantId,
      clusterId,
      refreshed.caseCount,
      refreshed.status,
    );
  }

  return {
    clusterId,
    movedCases,
    processed: members.length,
    truncated: cluster.caseCount > MAX_RECLUSTER_CASES,
    movedToClusterIds: [...movedTo],
  };
}
