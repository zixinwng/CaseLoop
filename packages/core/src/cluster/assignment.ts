import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Database } from "../db/database";
import {
  caseEvents,
  cases,
  problemClusters,
  type CaseSignalType,
  type ClusterSignalBucket,
} from "../db/schema";
import { normalizeQuery, sha256Hex } from "../domain/query-hash";
import type { ActionServices } from "../runtime/services";
import {
  centroidCompatible,
  cosineSimilarity,
  DEFAULT_EMBEDDING_THRESHOLD,
  mergeCentroid,
  parseCentroid,
  serializeCentroid,
  tryEmbedText,
  type EmbeddingCentroid,
} from "./embedding";
import { resolveProviderConfig } from "./provider";
import {
  MAX_RULE_CANDIDATES,
  selectRuleCandidate,
  signalBucketFor,
} from "./rules";

/**
 * L2 assignment and aggregate maintenance (design D5/D7). One Case belongs to
 * at most one cluster; `recomputeCluster` always aggregates from `cases`.
 */

export interface ClusterDeps {
  db: Database;
  services: ActionServices;
  fetchFn?: typeof fetch;
}

export interface AssignClusterInput {
  tenantId: string;
  caseId: string;
  query: string;
  signalType: CaseSignalType;
  /** Observation-only context used for the bucket key, never persisted. */
  category?: string;
  primarySymptomTag?: string;
}

export interface CreateClusterInput {
  tenantId: string;
  signalBucket: ClusterSignalBucket;
  query: string;
  title?: string;
  category?: string;
  primarySymptomTag?: string;
}

const MAX_CLUSTER_KEY_ATTEMPTS = 10;

export async function buildClusterKey(input: {
  signalBucket: ClusterSignalBucket;
  query: string;
  category?: string;
  primarySymptomTag?: string;
}): Promise<string> {
  const bucketPart = input.category ?? input.primarySymptomTag ?? "";
  const digest = await sha256Hex(
    `${input.signalBucket}\u0000${bucketPart}\u0000${normalizeQuery(input.query)}`,
  );
  return `ck_${digest.slice(0, 40)}`;
}

function fallbackTitle(query: string): string {
  return query.trim().slice(0, 120);
}

/** Creates a cluster, retrying `cluster_key` collisions with `-2`, `-3`, … */
export async function createCluster(
  deps: ClusterDeps,
  input: CreateClusterInput,
): Promise<typeof problemClusters.$inferSelect> {
  const { db } = deps;
  const baseKey = await buildClusterKey(input);
  const now = new Date();

  for (let attempt = 0; attempt < MAX_CLUSTER_KEY_ATTEMPTS; attempt += 1) {
    const clusterKey = attempt === 0 ? baseKey : `${baseKey}-${attempt + 1}`;
    const [existing] = await db
      .select({ id: problemClusters.id })
      .from(problemClusters)
      .where(
        and(
          eq(problemClusters.tenantId, input.tenantId),
          eq(problemClusters.clusterKey, clusterKey),
        ),
      )
      .limit(1);
    if (existing !== undefined) continue;

    const id = `clu_${crypto.randomUUID()}`;
    try {
      await db.insert(problemClusters).values({
        id,
        tenantId: input.tenantId,
        clusterKey,
        title: input.title ?? fallbackTitle(input.query),
        status: "open",
        signalBucket: input.signalBucket,
        rootCauseCategory: null,
        rootCauseSummary: null,
        confidence: null,
        affectedPv: 0,
        caseCount: 0,
        centroidEmbeddingJson: null,
        assigneeId: null,
        linkedRulesetVersion: null,
        linkedExperimentId: null,
        createdAt: now,
        updatedAt: now,
      });
      const [row] = await db
        .select()
        .from(problemClusters)
        .where(eq(problemClusters.id, id))
        .limit(1);
      if (row !== undefined) return row;
    } catch {
      // A concurrent writer took the key; retry with the next suffix.
    }
  }

  throw new Error("unable to allocate a unique cluster_key");
}

export async function findCluster(
  db: Database,
  tenantId: string,
  clusterId: string,
): Promise<typeof problemClusters.$inferSelect | undefined> {
  const [row] = await db
    .select()
    .from(problemClusters)
    .where(
      and(
        eq(problemClusters.id, clusterId),
        eq(problemClusters.tenantId, tenantId),
      ),
    )
    .limit(1);
  return row;
}

/** Recompute `affected_pv` / `case_count` from the member Cases. */
export async function recomputeCluster(
  db: Database,
  tenantId: string,
  clusterId: string,
): Promise<void> {
  const [aggregate] = await db
    .select({
      affectedPv: sql<number>`coalesce(sum(${cases.affectedPv}), 0)`,
      caseCount: sql<number>`count(*)`,
    })
    .from(cases)
    .where(
      and(eq(cases.tenantId, tenantId), eq(cases.clusterId, clusterId)),
    );

  await db
    .update(problemClusters)
    .set({
      affectedPv: Number(aggregate?.affectedPv ?? 0),
      caseCount: Number(aggregate?.caseCount ?? 0),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(problemClusters.id, clusterId),
        eq(problemClusters.tenantId, tenantId),
      ),
    );
}

async function representativeQueries(
  db: Database,
  tenantId: string,
  clusterIds: string[],
): Promise<Map<string, string>> {
  if (clusterIds.length === 0) return new Map();
  const rows = await db
    .select({
      clusterId: cases.clusterId,
      query: cases.query,
    })
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        inArray(cases.clusterId, clusterIds),
      ),
    )
    .orderBy(desc(cases.affectedPv), asc(cases.id));

  const out = new Map<string, string>();
  for (const row of rows) {
    if (row.clusterId !== null && !out.has(row.clusterId)) {
      out.set(row.clusterId, row.query);
    }
  }
  return out;
}

interface EmbeddingMatch {
  cluster: typeof problemClusters.$inferSelect;
  centroid: EmbeddingCentroid;
}

async function bestEmbeddingMatch(
  candidates: (typeof problemClusters.$inferSelect)[],
  embedded: EmbeddingCentroid,
): Promise<EmbeddingMatch | null> {
  let best: EmbeddingMatch | null = null;
  let bestScore = -1;
  for (const cluster of candidates) {
    const centroid = parseCentroid(cluster.centroidEmbeddingJson);
    if (centroid === null) continue;
    if (!centroidCompatible(centroid, embedded.model, embedded.dim)) continue;
    const score = cosineSimilarity(centroid.vector, embedded.vector);
    if (score >= DEFAULT_EMBEDDING_THRESHOLD && score > bestScore) {
      best = { cluster, centroid };
      bestScore = score;
    }
  }
  return best;
}

function hasIncompatibleCentroid(
  candidates: (typeof problemClusters.$inferSelect)[],
  embedded: EmbeddingCentroid,
): boolean {
  return candidates.some((cluster) => {
    const centroid = parseCentroid(cluster.centroidEmbeddingJson);
    return (
      centroid !== null &&
      !centroidCompatible(centroid, embedded.model, embedded.dim)
    );
  });
}

async function writeCaseEvidence(
  db: Database,
  caseId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await db.insert(caseEvents).values({
    id: crypto.randomUUID(),
    caseId,
    actorType: "system",
    actorId: null,
    kind: "evidence",
    payload: JSON.stringify(payload),
    createdAt: new Date(),
  });
}

/**
 * Assign one Case to the best active cluster. Embedding mode is tried first
 * when a provider exists; any failure or mismatch degrades to rule mode.
 * Closed clusters are never targets. `force` ignores the Case's current
 * cluster (used by `recluster`); the default keeps existing membership.
 */
export async function assignCaseToBestCluster(
  deps: ClusterDeps,
  input: AssignClusterInput & { force?: boolean },
): Promise<string | null> {
  const { db } = deps;
  const [caseRow] = await db
    .select()
    .from(cases)
    .where(
      and(eq(cases.id, input.caseId), eq(cases.tenantId, input.tenantId)),
    )
    .limit(1);
  if (caseRow === undefined) return null;
  if (caseRow.clusterId !== null && input.force !== true) {
    return caseRow.clusterId;
  }

  const previousClusterId = caseRow.clusterId;
  const bucket = signalBucketFor(input.signalType);
  const candidates = await db
    .select()
    .from(problemClusters)
    .where(
      and(
        eq(problemClusters.tenantId, input.tenantId),
        eq(problemClusters.signalBucket, bucket),
        ne(problemClusters.status, "closed"),
      ),
    )
    .orderBy(desc(problemClusters.affectedPv), asc(problemClusters.id))
    .limit(MAX_RULE_CANDIDATES);

  const provider = await resolveProviderConfig(
    db,
    deps.services,
    input.tenantId,
    "embedding",
  );

  let embedded: EmbeddingCentroid | null = null;
  if (provider !== null) {
    embedded = await tryEmbedText(
      {
        fetchFn: deps.fetchFn ?? fetch,
        ...(deps.services.ai === undefined ? {} : { ai: deps.services.ai }),
      },
      provider,
      normalizeQuery(input.query),
    );
  }

  let target: typeof problemClusters.$inferSelect | null = null;
  let targetCentroid: EmbeddingCentroid | null = null;
  let degradation: string | null = null;

  if (embedded !== null) {
    const match = await bestEmbeddingMatch(candidates, embedded);
    if (match !== null) {
      target = match.cluster;
      targetCentroid = match.centroid;
    } else if (hasIncompatibleCentroid(candidates, embedded)) {
      degradation = "model_or_dimension_mismatch";
    }
  }

  if (target === null && candidates.length > 0) {
    const representatives = await representativeQueries(
      db,
      input.tenantId,
      candidates.map((cluster) => cluster.id),
    );
    const ruleMatch = selectRuleCandidate(
      normalizeQuery(input.query),
      candidates.map((cluster) => ({
        id: cluster.id,
        query: representatives.get(cluster.id) ?? cluster.title,
        status: cluster.status,
        affectedPv: cluster.affectedPv,
      })),
    );
    if (ruleMatch !== null) {
      target =
        candidates.find((cluster) => cluster.id === ruleMatch.id) ?? null;
    }
  }

  let clusterId: string;
  if (target !== null) {
    clusterId = target.id;
    await db
      .update(problemClusters)
      .set({
        ...(targetCentroid !== null && embedded !== null
          ? {
              centroidEmbeddingJson: serializeCentroid(
                mergeCentroid(
                  targetCentroid,
                  embedded.vector,
                  target.caseCount,
                ),
              ),
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(problemClusters.id, target.id));
  } else {
    const cluster = await createCluster(deps, {
      tenantId: input.tenantId,
      signalBucket: bucket,
      query: input.query,
      ...(input.category === undefined ? {} : { category: input.category }),
      ...(input.primarySymptomTag === undefined
        ? {}
        : { primarySymptomTag: input.primarySymptomTag }),
    });
    clusterId = cluster.id;
    if (embedded !== null) {
      await db
        .update(problemClusters)
        .set({
          centroidEmbeddingJson: serializeCentroid(embedded),
          updatedAt: new Date(),
        })
        .where(eq(problemClusters.id, clusterId));
    }
  }

  await db
    .update(cases)
    .set({ clusterId, updatedAt: new Date() })
    .where(eq(cases.id, caseRow.id));

  await recomputeCluster(db, input.tenantId, clusterId);
  if (previousClusterId !== null && previousClusterId !== clusterId) {
    await recomputeCluster(db, input.tenantId, previousClusterId);
  }

  if (degradation !== null) {
    await writeCaseEvidence(db, caseRow.id, {
      type: "embedding_degraded",
      reason: degradation,
      clusterId,
    });
  }

  return clusterId;
}

/** Ingest path: keep an existing membership, otherwise assign the best match. */
export function assignClusterForCase(
  deps: ClusterDeps,
  input: AssignClusterInput,
): Promise<string | null> {
  return assignCaseToBestCluster(deps, input);
}
