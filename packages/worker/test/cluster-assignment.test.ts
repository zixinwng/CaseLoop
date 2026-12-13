/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@caseloop/core/actions";
import { createDb } from "../src/adapters/cloudflare/db";
import { actionServices } from "../src/adapters/cloudflare/services";
import {
  auditLogs,
  caseEvents,
  cases,
  llmProviders,
  problemClusters,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import {
  assignClusterForCase,
  createCluster,
  recomputeCluster,
} from "@caseloop/core/cluster/assignment";
import { serializeCentroid } from "@caseloop/core/cluster/embedding";
import { ingestBadcases } from "@caseloop/core/ingest/core";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const tenantId = "tenant-cluster";

function actor(tenant = tenantId): Actor {
  return {
    type: "system",
    userId: null,
    tenantId: tenant,
    role: "member",
    authMethod: "system",
    scopes: ["*"],
  };
}

function deps(fetchFn?: typeof fetch) {
  return {
    db,
    services: actionServices(testEnv),
    ...(fetchFn === undefined ? {} : { fetchFn }),
  };
}

async function ingestWithClustering(
  query: string,
  signal: "zero_result" | "low_relevance" | "feedback" = "low_relevance",
  batchId = `batch-${crypto.randomUUID()}`,
  fetchFn?: typeof fetch,
) {
  const base = deps(fetchFn);
  return ingestBadcases(
    {
      ...base,
      assignCluster: (input) => assignClusterForCase(base, input),
    },
    actor(),
    {
      source: "online_signal",
      batch_id: batchId,
      items: [{ query, signal_type: signal, affected_pv: 10 }],
    },
  );
}

async function clusters() {
  return db
    .select()
    .from(problemClusters)
    .where(eq(problemClusters.tenantId, tenantId));
}

beforeAll(async () => {
  await applyD1Migrations(
    testEnv.DB,
    testEnv.TEST_MIGRATIONS as unknown as D1Migration[],
  );
});

beforeEach(async () => {
  await db.delete(auditLogs);
  await db.delete(caseEvents);
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(llmProviders);
  await db.delete(webhookDeliveries);
});

describe("L2 cluster assignment", () => {
  it("groups similar queries in the same bucket and recomputes aggregates", async () => {
    await ingestWithClustering("iphone 16 pro", "low_relevance", "c1");
    await ingestWithClustering("iphone 16 pro max", "low_relevance", "c2");

    const rows = await clusters();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "open",
      signalBucket: "low_relevance",
      caseCount: 2,
      affectedPv: 20,
    });

    const casesInCluster = await db
      .select()
      .from(cases)
      .where(eq(cases.clusterId, rows[0]!.id));
    expect(casesInCluster).toHaveLength(2);
  });

  it("creates separate clusters for dissimilar queries or different buckets", async () => {
    await ingestWithClustering("refund policy", "low_relevance", "d1");
    await ingestWithClustering("iphone 16 pro", "low_relevance", "d2");
    expect(await clusters()).toHaveLength(2);

    // Same query, different signal bucket: never merged across buckets.
    await ingestWithClustering("退货政策", "zero_result", "d3");
    const rows = await clusters();
    expect(rows).toHaveLength(3);
    expect(
      rows.find((row) => row.signalBucket === "zero_result"),
    ).toBeDefined();
  });

  it("never reuses a closed cluster", async () => {
    await ingestWithClustering("closed cluster query", "low_relevance", "e1");
    const [first] = await clusters();
    await db
      .update(problemClusters)
      .set({ status: "closed", updatedAt: new Date() })
      .where(eq(problemClusters.id, first!.id));

    // A similar but distinct query needs a new Case, and the closed cluster is
    // not an eligible target.
    await ingestWithClustering("closed cluster queries", "low_relevance", "e2");
    const rows = await clusters();
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.status === "open")).toHaveLength(1);
  });

  it("retries cluster_key collisions with a numeric suffix", async () => {
    const input = {
      tenantId,
      signalBucket: "low_relevance" as const,
      query: "collision query",
    };
    const first = await createCluster(deps(), input);
    const second = await createCluster(deps(), input);
    expect(first.clusterKey).not.toBe(second.clusterKey);
    expect(second.clusterKey).toBe(`${first.clusterKey}-2`);
  });

  it("recomputeCluster sums member PV and count from the cases table", async () => {
    const cluster = await createCluster(deps(), {
      tenantId,
      signalBucket: "low_relevance",
      query: "recompute query",
    });
    const now = new Date();
    await db.insert(cases).values([
      {
        id: crypto.randomUUID(),
        tenantId,
        query: "a",
        queryHash: "hash-a",
        source: "manual",
        affectedPv: 7,
        clusterId: cluster.id,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        tenantId,
        query: "b",
        queryHash: "hash-b",
        source: "manual",
        affectedPv: 13,
        clusterId: cluster.id,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await recomputeCluster(db, tenantId, cluster.id);
    const [row] = await db
      .select()
      .from(problemClusters)
      .where(eq(problemClusters.id, cluster.id));
    expect(row).toMatchObject({ affectedPv: 20, caseCount: 2 });
  });

  it("uses embedding cosine >= 0.82 and updates the centroid incrementally", async () => {
    await db.insert(llmProviders).values({
      id: crypto.randomUUID(),
      tenantId,
      name: "embed",
      purpose: "embedding",
      type: "openai_compat",
      baseUrl: "https://embed.example.com",
      model: "stub-embed",
      apiKey: null,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const fetchFn = (async () =>
      new Response(JSON.stringify({ data: [{ embedding: [1, 0] }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;

    // Rule similarity between these two is below the threshold.
    await ingestWithClustering("refund policy", "low_relevance", "f1", fetchFn);
    await ingestWithClustering("iphone 16", "low_relevance", "f2", fetchFn);

    const rows = await clusters();
    expect(rows).toHaveLength(1);
    const centroid = JSON.parse(rows[0]!.centroidEmbeddingJson ?? "{}") as {
      model: string;
      dim: number;
      vector: number[];
    };
    expect(centroid.model).toBe("stub-embed");
    expect(centroid.dim).toBe(2);
  });

  it("does not mix vectors across models and falls back to rules", async () => {
    const cluster = await createCluster(deps(), {
      tenantId,
      signalBucket: "low_relevance",
      query: "iphone 16 pro",
    });
    await db
      .update(problemClusters)
      .set({
        centroidEmbeddingJson: serializeCentroid({
          model: "old-model",
          dim: 2,
          vector: [1, 0],
        }),
        updatedAt: new Date(),
      })
      .where(eq(problemClusters.id, cluster.id));

    await db.insert(llmProviders).values({
      id: crypto.randomUUID(),
      tenantId,
      name: "embed",
      purpose: "embedding",
      type: "openai_compat",
      baseUrl: "https://embed.example.com",
      model: "new-model",
      apiKey: null,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const fetchFn = (async () =>
      new Response(JSON.stringify({ data: [{ embedding: [0, 1] }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;

    await ingestWithClustering(
      "iphone 16 pro",
      "low_relevance",
      "g1",
      fetchFn,
    );

    const rows = await clusters();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.caseCount).toBe(1);
    // The old centroid is preserved rather than mixed with the new model.
    const centroid = JSON.parse(row!.centroidEmbeddingJson ?? "{}") as {
      model: string;
    };
    expect(centroid.model).toBe("old-model");

    const [caseRow] = await db
      .select()
      .from(cases)
      .where(and(eq(cases.tenantId, tenantId), eq(cases.clusterId, row!.id)));
    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, caseRow!.id));
    expect(
      events.some((event) =>
        (event.payload ?? "").includes("embedding_degraded"),
      ),
    ).toBe(true);
  });
});
