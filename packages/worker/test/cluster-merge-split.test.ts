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

async function register(): Promise<{ cookie: string; tenantId: string }> {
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
  };
}

async function seedCluster(input: {
  id: string;
  tenantId: string;
  status?: ClusterStatus;
  affectedPv?: number;
  caseCount?: number;
}): Promise<void> {
  await db.insert(problemClusters).values({
    id: input.id,
    tenantId: input.tenantId,
    clusterKey: `ck_${input.id}`,
    title: `Cluster ${input.id}`,
    status: input.status ?? "open",
    signalBucket: "low_relevance",
    affectedPv: input.affectedPv ?? 0,
    caseCount: input.caseCount ?? 0,
  });
}

async function seedCase(input: {
  id: string;
  tenantId: string;
  clusterId: string;
  query?: string;
  affectedPv?: number;
}): Promise<void> {
  const query = input.query ?? `query ${input.id}`;
  await db.insert(cases).values({
    id: input.id,
    tenantId: input.tenantId,
    query,
    queryHash: await computeQueryHash(query),
    source: "manual",
    status: "new",
    severity: "medium",
    signalType: "low_relevance",
    affectedPv: input.affectedPv ?? 10,
    clusterId: input.clusterId,
  });
}

function post(
  path: string,
  body: unknown,
  cookie: string,
): Promise<Response> {
  return Promise.resolve(app.request(
    `https://example.com${path}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    },
    testEnv as unknown as Record<string, unknown>,
  ));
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
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
  await db.delete(memberships);
  await db.delete(users);
  await db.delete(tenants);
  await db.delete(setupState);
});

describe("POST /v1/clusters/merge", () => {
  it("defaults to the largest cluster, moves cases, closes sources and recomputes", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_big",
      tenantId: session.tenantId,
      status: "attributed",
      affectedPv: 100,
    });
    await seedCluster({
      id: "clu_mid",
      tenantId: session.tenantId,
      status: "open",
      affectedPv: 50,
    });
    await seedCluster({
      id: "clu_small",
      tenantId: session.tenantId,
      status: "fixing",
      affectedPv: 30,
    });
    await seedCase({
      id: "cas_1",
      tenantId: session.tenantId,
      clusterId: "clu_big",
      affectedPv: 100,
    });
    await seedCase({
      id: "cas_2",
      tenantId: session.tenantId,
      clusterId: "clu_mid",
      affectedPv: 50,
    });
    await seedCase({
      id: "cas_3",
      tenantId: session.tenantId,
      clusterId: "clu_small",
      affectedPv: 30,
    });

    const response = await post(
      "/v1/clusters/merge",
      { cluster_ids: ["clu_big", "clu_mid", "clu_small"] },
      session.cookie,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      target_cluster_id: string;
      moved_cases: number;
    };
    expect(body).toMatchObject({
      target_cluster_id: "clu_big",
      moved_cases: 2,
    });

    expect(await clusterRow("clu_big")).toMatchObject({
      status: "fixing",
      affectedPv: 180,
      caseCount: 3,
    });
    expect(await clusterRow("clu_mid")).toMatchObject({
      status: "closed",
      affectedPv: 0,
      caseCount: 0,
    });
    expect(await clusterRow("clu_small")).toMatchObject({
      status: "closed",
      affectedPv: 0,
      caseCount: 0,
    });

    const memberIds = (await db.select().from(cases)).map(
      (row) => row.clusterId,
    );
    expect(memberIds).toEqual(["clu_big", "clu_big", "clu_big"]);

    expect(
      (await db.select().from(auditLogs)).some(
        (row) => row.action === "cluster.merge",
      ),
    ).toBe(true);
  });

  it("honours an explicit target cluster", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_a",
      tenantId: session.tenantId,
      affectedPv: 100,
    });
    await seedCluster({
      id: "clu_b",
      tenantId: session.tenantId,
      affectedPv: 10,
    });

    const response = await post(
      "/v1/clusters/merge",
      { cluster_ids: ["clu_a", "clu_b"], target_cluster_id: "clu_b" },
      session.cookie,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      target_cluster_id: "clu_b",
    });
    expect((await clusterRow("clu_a"))?.status).toBe("closed");
  });

  it("requires at least two distinct clusters", async () => {
    const session = await register();
    await seedCluster({ id: "clu_a", tenantId: session.tenantId });

    const response = await post(
      "/v1/clusters/merge",
      { cluster_ids: ["clu_a"] },
      session.cookie,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "invalid_params" });
  });

  it("hides a foreign cluster", async () => {
    const session = await register();
    await seedCluster({ id: "clu_a", tenantId: session.tenantId });
    await seedCluster({ id: "clu_foreign", tenantId: "tenant-other" });

    const response = await post(
      "/v1/clusters/merge",
      { cluster_ids: ["clu_a", "clu_foreign"] },
      session.cookie,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("POST /v1/clusters/:cluster_id/split", () => {
  it("creates a new open cluster for split-out cases", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_src",
      tenantId: session.tenantId,
      affectedPv: 60,
      caseCount: 3,
    });
    for (const [id, pv] of [
      ["cas_1", 10],
      ["cas_2", 20],
      ["cas_3", 30],
    ] as const) {
      await seedCase({
        id,
        tenantId: session.tenantId,
        clusterId: "clu_src",
        query: "iphone 16 pro",
        affectedPv: pv,
      });
    }

    const response = await post(
      "/v1/clusters/clu_src/split",
      { case_ids: ["cas_3"], title: "Split cluster" },
      session.cookie,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      cluster_id: string;
      created_cluster_id?: string;
      moved_cases: number;
    };
    expect(body).toMatchObject({ moved_cases: 1 });
    expect(body.created_cluster_id).toBeDefined();
    expect(body.created_cluster_id).not.toBe("clu_src");

    const created = await clusterRow(body.created_cluster_id!);
    expect(created).toMatchObject({ status: "open", affectedPv: 30, caseCount: 1 });
    expect(await clusterRow("clu_src")).toMatchObject({
      affectedPv: 30,
      caseCount: 2,
    });
  });

  it("moves cases into an existing target cluster", async () => {
    const session = await register();
    await seedCluster({ id: "clu_src", tenantId: session.tenantId });
    await seedCluster({ id: "clu_target", tenantId: session.tenantId });
    await seedCase({
      id: "cas_1",
      tenantId: session.tenantId,
      clusterId: "clu_src",
      affectedPv: 5,
    });

    const response = await post(
      "/v1/clusters/clu_src/split",
      { case_ids: ["cas_1"], target_cluster_id: "clu_target" },
      session.cookie,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      cluster_id: "clu_target",
      moved_cases: 1,
    });
    expect(await clusterRow("clu_target")).toMatchObject({
      affectedPv: 5,
      caseCount: 1,
    });
    expect(await clusterRow("clu_src")).toMatchObject({
      affectedPv: 0,
      caseCount: 0,
    });
  });

  it("rejects cases that are not members and moves nothing", async () => {
    const session = await register();
    await seedCluster({ id: "clu_src", tenantId: session.tenantId });
    await seedCluster({ id: "clu_other", tenantId: session.tenantId });
    await seedCase({
      id: "cas_1",
      tenantId: session.tenantId,
      clusterId: "clu_src",
    });
    await seedCase({
      id: "cas_other",
      tenantId: session.tenantId,
      clusterId: "clu_other",
    });

    const response = await post(
      "/v1/clusters/clu_src/split",
      { case_ids: ["cas_1", "cas_other"] },
      session.cookie,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid_params" });

    const [row] = await db
      .select()
      .from(cases)
      .where(eq(cases.id, "cas_1"));
    expect(row?.clusterId).toBe("clu_src");
  });
});

describe("POST /v1/clusters/:cluster_id/recluster", () => {
  it("moves an outlier to the closest active cluster", async () => {
    const session = await register();
    await seedCluster({ id: "clu_apple", tenantId: session.tenantId });
    await seedCluster({ id: "clu_xiaomi", tenantId: session.tenantId });
    await seedCase({
      id: "cas_apple",
      tenantId: session.tenantId,
      clusterId: "clu_apple",
      query: "iphone 16 pro",
    });
    await seedCase({
      id: "cas_xiaomi",
      tenantId: session.tenantId,
      clusterId: "clu_xiaomi",
      query: "xiaomi phone 13",
    });
    // Directly attached outlier that does not belong to the Apple cluster.
    await seedCase({
      id: "cas_outlier",
      tenantId: session.tenantId,
      clusterId: "clu_apple",
      query: "xiaomi phone 14",
    });

    const response = await post(
      "/v1/clusters/clu_apple/recluster",
      {},
      session.cookie,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      cluster_id: "clu_apple",
      moved_cases: 1,
      truncated: false,
    });

    const [outlier] = await db
      .select()
      .from(cases)
      .where(eq(cases.id, "cas_outlier"));
    expect(outlier?.clusterId).toBe("clu_xiaomi");
    expect(await clusterRow("clu_apple")).toMatchObject({ caseCount: 1 });
    expect(await clusterRow("clu_xiaomi")).toMatchObject({ caseCount: 2 });
  });

  it("reports truncation above 500 member cases", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_big",
      tenantId: session.tenantId,
      caseCount: 600,
    });
    await seedCase({
      id: "cas_1",
      tenantId: session.tenantId,
      clusterId: "clu_big",
      query: "iphone 16 pro",
    });

    const response = await post(
      "/v1/clusters/clu_big/recluster",
      {},
      session.cookie,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ truncated: true });
  });
});
