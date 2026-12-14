/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import { computeQueryHash } from "@caseloop/core/domain/query-hash";
import {
  auditLogs,
  cases,
  memberships,
  problemClusters,
  setupState,
  sisterLinks,
  tenants,
  users,
  webhookDeliveries,
  type CaseSource,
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
  status: ClusterStatus;
  affectedPv: number;
  rootCauseCategory?: string;
}): Promise<void> {
  await db.insert(problemClusters).values({
    id: input.id,
    tenantId: input.tenantId,
    clusterKey: `ck_${input.id}`,
    title: `Cluster ${input.id}`,
    status: input.status,
    signalBucket: "low_relevance",
    rootCauseCategory: (input.rootCauseCategory ?? null) as never,
    affectedPv: input.affectedPv,
    caseCount: 0,
  });
}

async function seedCase(input: {
  id: string;
  tenantId: string;
  source: CaseSource;
}): Promise<void> {
  await db.insert(cases).values({
    id: input.id,
    tenantId: input.tenantId,
    query: `query ${input.id}`,
    queryHash: await computeQueryHash(`query ${input.id}`),
    source: input.source,
    status: "new",
    severity: "medium",
    signalType: "low_relevance",
  });
}

function getDashboard(cookie: string): Promise<Response> {
  return Promise.resolve(app.request(
    "https://example.com/v1/dashboard",
    { headers: { cookie } },
    testEnv as unknown as Record<string, unknown>,
  ));
}

beforeAll(async () => {
  await applyD1Migrations(
    testEnv.DB,
    testEnv.TEST_MIGRATIONS as unknown as D1Migration[],
  );
});

beforeEach(async () => {
  await db.delete(auditLogs);
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
  await db.delete(memberships);
  await db.delete(users);
  await db.delete(tenants);
  await db.delete(setupState);
});

describe("GET /v1/dashboard", () => {
  it("returns zeroed governance metrics for an empty tenant", async () => {
    const session = await register();
    const response = await getDashboard(session.cookie);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      open_clusters: 0,
      total_affected_pv: 0,
      clusters_by_status: {
        open: 0,
        attributed: 0,
        fixing: 0,
        verified: 0,
        closed: 0,
      },
      root_cause_distribution: {
        tokenization: 0,
        synonym: 0,
        recall: 0,
        ranking: 0,
        data: 0,
        frontend: 0,
        other: 0,
      },
      source_distribution: {
        manual: 0,
        queryjudge: 0,
        online_signal: 0,
        feedback: 0,
        csv_import: 0,
      },
      pending_verification: 0,
      pending_attribution_clusters: 0,
      merge_suggestion_clusters: 0,
      handoff_sent_clusters: 0,
    });
  });

  it("aggregates cluster status, PV, root cause and case source", async () => {
    const session = await register();
    await seedCluster({
      id: "clu_1",
      tenantId: session.tenantId,
      status: "open",
      affectedPv: 100,
    });
    await seedCluster({
      id: "clu_2",
      tenantId: session.tenantId,
      status: "open",
      affectedPv: 20,
      rootCauseCategory: "synonym",
    });
    await seedCluster({
      id: "clu_3",
      tenantId: session.tenantId,
      status: "attributed",
      affectedPv: 30,
      rootCauseCategory: "synonym",
    });
    await seedCluster({
      id: "clu_4",
      tenantId: session.tenantId,
      status: "fixing",
      affectedPv: 40,
      rootCauseCategory: "recall",
    });
    await seedCluster({
      id: "clu_5",
      tenantId: session.tenantId,
      status: "verified",
      affectedPv: 10,
    });
    await seedCluster({
      id: "clu_6",
      tenantId: session.tenantId,
      status: "closed",
      affectedPv: 5,
    });

    await seedCase({ id: "cas_1", tenantId: session.tenantId, source: "manual" });
    await seedCase({ id: "cas_2", tenantId: session.tenantId, source: "queryjudge" });
    await seedCase({ id: "cas_3", tenantId: session.tenantId, source: "queryjudge" });
    await seedCase({ id: "cas_4", tenantId: session.tenantId, source: "feedback" });

    const body = (await (await getDashboard(session.cookie)).json()) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      open_clusters: 2,
      total_affected_pv: 205,
      clusters_by_status: {
        open: 2,
        attributed: 1,
        fixing: 1,
        verified: 1,
        closed: 1,
      },
      pending_verification: 2,
    });
    expect(body.root_cause_distribution).toMatchObject({
      synonym: 2,
      recall: 1,
      tokenization: 0,
    });
    expect(body.source_distribution).toMatchObject({
      manual: 1,
      queryjudge: 2,
      feedback: 1,
      online_signal: 0,
      csv_import: 0,
    });
  });

  it("is readable by a viewer", async () => {
    const session = await register();
    await db
      .update(memberships)
      .set({ role: "viewer" })
      .where(eq(memberships.tenantId, session.tenantId));

    expect((await getDashboard(session.cookie)).status).toBe(200);
  });
});
