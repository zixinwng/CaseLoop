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
  snapshots,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import {
  CLUSTER_ATTRIBUTION_THRESHOLD,
  maybeEnqueueClusterAttribution,
} from "@caseloop/core/cluster/attribution";
import { processAttributionMessage } from "@caseloop/core/attribution/consumer";
import { ingestBadcases } from "@caseloop/core/ingest/core";
import type { AttributionQueueMessage } from "@caseloop/core/queues";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const tenantId = "tenant-l3";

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

function deps(fetchFn: typeof fetch) {
  return { db, services: actionServices(testEnv), fetchFn };
}

function jsonResponse(content: string, status = 200): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status, headers: { "content-type": "application/json" } },
  );
}

function proposal(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    title: "品牌英文缩写未做同义词映射",
    root_cause_category: "synonym",
    root_cause_summary: "主词未扩展至苹果16 Pro",
    confidence: 86,
    evidence_refs: ["case:cas_01", "case:missing"],
    recommendation: "补充同义词映射",
    suggested_merge_cluster_ids: ["clu_02"],
    ...overrides,
  });
}

async function seedCluster(): Promise<string> {
  const now = new Date();
  const clusterId = "clu_01";
  await db.insert(problemClusters).values({
    id: clusterId,
    tenantId,
    clusterKey: "ck_l3",
    title: "待归因簇",
    status: "open",
    signalBucket: "low_relevance",
    affectedPv: 300,
    caseCount: 2,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(problemClusters).values({
    id: "clu_02",
    tenantId,
    clusterKey: "ck_l3_other",
    title: "另一个簇",
    status: "open",
    signalBucket: "low_relevance",
    affectedPv: 10,
    caseCount: 1,
    createdAt: now,
    updatedAt: now,
  });

  for (const [index, query] of ["iphone16pro", "苹果16 Pro"].entries()) {
    await db.insert(cases).values({
      id: index === 0 ? "cas_01" : "cas_02",
      tenantId,
      query,
      queryHash: `hash-${index}`,
      source: "queryjudge",
      affectedPv: index === 0 ? 200 : 100,
      clusterId,
      symptomTagsJson: JSON.stringify(["category_mismatch"]),
      reasonsJson: JSON.stringify(["首位返回手机壳配件"]),
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(snapshots).values({
      id: index === 0 ? "snap_01" : "snap_02",
      tenantId,
      caseId: index === 0 ? "cas_01" : "cas_02",
      connectorId: "queryjudge:proj_01",
      query,
      items: JSON.stringify([
        { item_id: "sku_1", title: "手机壳", category: "配件", rank: 1 },
      ]),
      trigger: "ingest",
      createdAt: now,
    });
  }
  return clusterId;
}

async function seedProvider(): Promise<void> {
  await db.insert(llmProviders).values({
    id: crypto.randomUUID(),
    tenantId,
    name: "attribution",
    purpose: "attribution",
    type: "openai_compat",
    baseUrl: "https://llm.example.com",
    model: "cluster-model",
    apiKey: null,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

async function clusterRow(id: string) {
  const [row] = await db
    .select()
    .from(problemClusters)
    .where(eq(problemClusters.id, id));
  return row;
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
  await db.delete(snapshots);
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(llmProviders);
  await db.delete(webhookDeliveries);
});

describe("CASE_ATTRIBUTION cluster messages", () => {
  it("writes a valid cluster attribution without merging suggestions", async () => {
    const clusterId = await seedCluster();
    await seedProvider();

    const fetchFn = (async () => jsonResponse(proposal())) as typeof fetch;
    await processAttributionMessage(deps(fetchFn), {
      kind: "cluster",
      clusterId,
      tenantId,
    });

    const row = await clusterRow(clusterId);
    expect(row).toMatchObject({
      status: "open",
      title: "品牌英文缩写未做同义词映射",
      rootCauseCategory: "synonym",
      rootCauseSummary: "主词未扩展至苹果16 Pro",
      confidence: 86,
      recommendation: "补充同义词映射",
    });
    expect(JSON.parse(row?.suggestedMergeClusterIdsJson ?? "[]")).toEqual([
      "clu_02",
    ]);
    // The suggested merge is advisory: both clusters still exist.
    expect(await db.select().from(problemClusters)).toHaveLength(2);
    const audits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantId),
          eq(auditLogs.action, "cluster.attribution"),
        ),
      );
    expect(audits).toHaveLength(1);
  });

  it("rejects an invalid payload and audits the failure", async () => {
    const clusterId = await seedCluster();
    await seedProvider();

    const fetchFn = (async () =>
      jsonResponse(proposal({ root_cause_category: "infra" }))) as typeof fetch;
    await processAttributionMessage(deps(fetchFn), {
      kind: "cluster",
      clusterId,
      tenantId,
    });

    const row = await clusterRow(clusterId);
    expect(row?.title).toBe("待归因簇");
    expect(row?.rootCauseCategory).toBeNull();

    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "cluster.attribution_failed"));
    expect(audit).toBeDefined();
    expect(audit?.detail).toContain("llm_bad_response");
  });

  it("degrades without an attribution provider and keeps the cluster open", async () => {
    const clusterId = await seedCluster();
    // No provider is seeded.

    const fetchFn = (async () => jsonResponse(proposal())) as typeof fetch;
    await processAttributionMessage(deps(fetchFn), {
      kind: "cluster",
      clusterId,
      tenantId,
    });

    const row = await clusterRow(clusterId);
    expect(row).toMatchObject({ status: "open", title: "待归因簇" });
    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "cluster.attribution_failed"));
    expect(audit?.detail).toContain("llm_not_configured");
  });

  it("stays open when the attribution queue is missing", async () => {
    const clusterId = await seedCluster();
    const queued = await maybeEnqueueClusterAttribution(
      {},
      tenantId,
      clusterId,
      1,
      "open",
    );
    expect(queued).toBe(false);
    expect((await clusterRow(clusterId))?.status).toBe("open");
  });

  it("force enqueues below the threshold but refuses closed clusters", async () => {
    const clusterId = await seedCluster();
    const sent: AttributionQueueMessage[] = [];
    const services = {
      ...actionServices(testEnv),
      attributionQueue: {
        async send(body: AttributionQueueMessage) {
          sent.push(body);
        },
      },
    };

    await expect(
      maybeEnqueueClusterAttribution(services, tenantId, clusterId, 2, "open"),
    ).resolves.toBe(false);
    await expect(
      maybeEnqueueClusterAttribution(services, tenantId, clusterId, 2, "open", {
        force: true,
      }),
    ).resolves.toBe(true);
    expect(sent).toEqual([{ kind: "cluster", clusterId, tenantId }]);

    await db
      .update(problemClusters)
      .set({ status: "closed" })
      .where(eq(problemClusters.id, clusterId));
    await expect(
      maybeEnqueueClusterAttribution(services, tenantId, clusterId, 2, "closed", {
        force: true,
      }),
    ).resolves.toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("enqueues L3 when a new cluster reaches the threshold", async () => {
    const sent: AttributionQueueMessage[] = [];
    const services = {
      ...actionServices(testEnv),
      attributionQueue: {
        async send(body: AttributionQueueMessage) {
          sent.push(body);
        },
      },
    };

    const queries = [
      "iphone 16 pro",
      "iphone 16 pro max",
      "iphone 16 pro plus",
      "iphone 16 pro mini",
      "iphone 16 pro ultra",
    ];
    let clusterId = "";
    for (const [index, query] of queries.entries()) {
      const result = await ingestBadcases(
        { db, services },
        actor(),
        {
          source: "online_signal",
          batch_id: `threshold-${index}`,
          items: [{ query, affected_pv: 10 }],
        },
      );
      clusterId = result.cluster_ids[0] ?? clusterId;
    }

    const row = await clusterRow(clusterId);
    expect(row?.caseCount).toBe(CLUSTER_ATTRIBUTION_THRESHOLD);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.at(-1)).toEqual({ kind: "cluster", clusterId, tenantId });
  });
});
