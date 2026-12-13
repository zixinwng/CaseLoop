/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import { computeQueryHash } from "@caseloop/core/domain/query-hash";
import {
  auditLogs,
  caseEvents,
  cases,
  memberships,
  problemClusters,
  setupState,
  sisterLinks,
  tenants,
  users,
  webhookDeliveries,
  type CaseSource,
  type CaseStatus,
  type ClusterStatus,
} from "@caseloop/core/db/schema";
import { createDb } from "../src/adapters/cloudflare/db";
import { buildServices } from "../src/adapters/cloudflare/services";
import type { Env } from "../src/env";
import { sessionCookieOf } from "./helpers";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const app = createApp((bindings) =>
  buildServices(bindings as unknown as Env),
);
const password = "correct-horse-battery-staple";

interface Session {
  cookie: string;
  tenantId: string;
  userId: string;
}

async function register(): Promise<Session> {
  const response = await app.request(
    "https://example.com/v1/auth/register",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "A", email: "a@example.com", password }),
    },
    testEnv as unknown as Record<string, unknown>,
  );
  expect(response.status).toBe(200);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, "a@example.com"));
  const [membership] = await db
    .select()
    .from(memberships)
    .where(eq(memberships.userId, user!.id));
  return {
    cookie: sessionCookieOf(response),
    tenantId: membership!.tenantId,
    userId: user!.id,
  };
}

async function seedCluster(input: {
  id: string;
  tenantId: string;
  status?: ClusterStatus;
  affectedPv?: number;
  caseCount?: number;
  rootCauseCategory?: string;
  assigneeId?: string | null;
  title?: string;
}): Promise<void> {
  await db.insert(problemClusters).values({
    id: input.id,
    tenantId: input.tenantId,
    clusterKey: `ck_${input.id}`,
    title: input.title ?? `Cluster ${input.id}`,
    status: input.status ?? "open",
    signalBucket: "low_relevance",
    rootCauseCategory: (input.rootCauseCategory ?? null) as never,
    affectedPv: input.affectedPv ?? 0,
    caseCount: input.caseCount ?? 0,
    assigneeId: input.assigneeId ?? null,
  });
}

async function seedCase(input: {
  id: string;
  tenantId: string;
  clusterId: string;
  query?: string;
  status?: CaseStatus;
  source?: CaseSource;
  affectedPv?: number;
  symptomTags?: string[];
}): Promise<void> {
  const query = input.query ?? `query ${input.id}`;
  await db.insert(cases).values({
    id: input.id,
    tenantId: input.tenantId,
    query,
    queryHash: await computeQueryHash(query),
    source: input.source ?? "manual",
    status: input.status ?? "new",
    severity: "medium",
    signalType: "low_relevance",
    affectedPv: input.affectedPv ?? 0,
    clusterId: input.clusterId,
    symptomTagsJson:
      input.symptomTags === undefined ? null : JSON.stringify(input.symptomTags),
  });
}

function get(path: string, cookie: string): Promise<Response> {
  return Promise.resolve(app.request(
    `https://example.com${path}`,
    { headers: { cookie } },
    testEnv as unknown as Record<string, unknown>,
  ));
}

interface ClusterListBody {
  clusters: Array<{
    cluster_id: string;
    status: string;
    affected_pv: number;
    representative_queries: Array<{ case_id: string; affected_pv: number }>;
  }>;
  next_cursor: string | null;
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
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
  await db.delete(memberships);
  await db.delete(users);
  await db.delete(tenants);
  await db.delete(setupState);
});

describe("GET /v1/clusters", () => {
  it("defaults to affected_pv DESC and accepts a status CSV", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_low",
      tenantId: session.tenantId,
      status: "open",
      affectedPv: 10,
    });
    await seedCluster({
      id: "clu_high",
      tenantId: session.tenantId,
      status: "attributed",
      affectedPv: 90,
    });
    await seedCluster({
      id: "clu_closed",
      tenantId: session.tenantId,
      status: "closed",
      affectedPv: 500,
    });

    const response = await get(
      "/v1/clusters?status=open,attributed&sort=affected_pv_desc&limit=20",
      session.cookie,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as ClusterListBody;
    expect(body.clusters.map((cluster) => cluster.cluster_id)).toEqual([
      "clu_high",
      "clu_low",
    ]);
    expect(body.next_cursor).toBeNull();
  });

  it("rejects unsupported sort values", async () => {
    const session = await register();
    const response = await get("/v1/clusters?sort=created_at", session.cookie);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid_params" });
  });

  it("filters by root cause, source, assignee and free text", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_synonym",
      tenantId: session.tenantId,
      rootCauseCategory: "synonym",
      assigneeId: session.userId,
      affectedPv: 50,
      title: "品牌缩写",
    });
    await seedCluster({
      id: "clu_recall",
      tenantId: session.tenantId,
      rootCauseCategory: "recall",
      affectedPv: 40,
    });
    await seedCase({
      id: "cas_qj",
      tenantId: session.tenantId,
      clusterId: "clu_synonym",
      source: "queryjudge",
      query: "iphone16pro",
    });
    await seedCase({
      id: "cas_manual",
      tenantId: session.tenantId,
      clusterId: "clu_recall",
      source: "manual",
    });

    const byRoot = (await (
      await get("/v1/clusters?root_cause_category=synonym", session.cookie)
    ).json()) as ClusterListBody;
    expect(byRoot.clusters.map((row) => row.cluster_id)).toEqual([
      "clu_synonym",
    ]);

    const bySource = (await (
      await get("/v1/clusters?source=queryjudge", session.cookie)
    ).json()) as ClusterListBody;
    expect(bySource.clusters.map((row) => row.cluster_id)).toEqual([
      "clu_synonym",
    ]);

    const byAssignee = (await (
      await get(`/v1/clusters?assignee_id=${session.userId}`, session.cookie)
    ).json()) as ClusterListBody;
    expect(byAssignee.clusters.map((row) => row.cluster_id)).toEqual([
      "clu_synonym",
    ]);

    const byQuery = (await (
      await get("/v1/clusters?q=iphone16", session.cookie)
    ).json()) as ClusterListBody;
    expect(byQuery.clusters.map((row) => row.cluster_id)).toEqual([
      "clu_synonym",
    ]);
  });

  it("paginates with an affected_pv cursor", async () => {
    const session = await register();
    for (const [id, pv] of [
      ["clu_a", 300],
      ["clu_b", 200],
      ["clu_c", 100],
    ] as const) {
      await seedCluster({
        id,
        tenantId: session.tenantId,
        affectedPv: pv,
      });
    }

    const first = (await (
      await get("/v1/clusters?limit=2", session.cookie)
    ).json()) as ClusterListBody;
    expect(first.clusters.map((row) => row.cluster_id)).toEqual([
      "clu_a",
      "clu_b",
    ]);
    expect(first.next_cursor).toBe("200:clu_b");

    const second = (await (
      await get(
        `/v1/clusters?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`,
        session.cookie,
      )
    ).json()) as ClusterListBody;
    expect(second.clusters.map((row) => row.cluster_id)).toEqual(["clu_c"]);
    expect(second.next_cursor).toBeNull();
  });

  it("returns the top five representative queries per cluster", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_01",
      tenantId: session.tenantId,
      affectedPv: 600,
      caseCount: 6,
    });
    for (let index = 0; index < 6; index += 1) {
      await seedCase({
        id: `cas_${index}`,
        tenantId: session.tenantId,
        clusterId: "clu_01",
        query: `query ${index}`,
        affectedPv: index * 100,
        symptomTags: ["category_mismatch"],
      });
    }

    const body = (await (
      await get("/v1/clusters", session.cookie)
    ).json()) as ClusterListBody;
    const reps = body.clusters[0]!.representative_queries;
    expect(reps).toHaveLength(5);
    expect(reps[0]).toMatchObject({ case_id: "cas_5", affected_pv: 500 });
  });
});

describe("GET /v1/clusters/:cluster_id", () => {
  it("returns the contract fields, events and allowed transitions", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_01",
      tenantId: session.tenantId,
      status: "attributed",
      affectedPv: 80,
      caseCount: 1,
      rootCauseCategory: "synonym",
    });
    await seedCase({
      id: "cas_01",
      tenantId: session.tenantId,
      clusterId: "clu_01",
      affectedPv: 80,
    });
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      tenantId: session.tenantId,
      userId: session.userId,
      action: "cluster.update",
      entity: "cluster",
      entityId: "clu_01",
      detail: JSON.stringify({ status: "attributed" }),
    });

    const response = await get("/v1/clusters/clu_01", session.cookie);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      cluster_id: "clu_01",
      status: "attributed",
      signal_bucket: "low_relevance",
      root_cause_category: "synonym",
      affected_pv: 80,
      case_count: 1,
      linked_ruleset_version: null,
      linked_experiment_id: null,
    });
    expect(body.allowed_transitions).toEqual(["fixing", "open", "closed"]);
    expect(body.events).toEqual([
      expect.objectContaining({ action: "cluster.update" }),
    ]);
    expect(body.representative_queries).toHaveLength(1);
  });

  it("hides a cluster from another tenant", async () => {
    const session = await register();
    await seedCluster({ id: "clu_foreign", tenantId: "tenant-other" });

    expect((await get("/v1/clusters/clu_foreign", session.cookie)).status).toBe(
      404,
    );
  });
});
