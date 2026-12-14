/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import { computeQueryHash } from "@caseloop/core/domain/query-hash";
import {
  auditLogs,
  cases,
  clusterHandoffs,
  memberships,
  problemClusters,
  setupState,
  sisterLinks,
  tenants,
  users,
  webhookDeliveries,
  type CaseStatus,
} from "@caseloop/core/db/schema";
import {
  decryptCredential,
  encryptCredential,
  loadCredentialKey,
} from "@caseloop/core/crypto/credentials";
import { hmacSha256Hex } from "@caseloop/core/webhooks/signature";
import type { AttributionQueueMessage } from "@caseloop/core/queues";
import { createDb } from "../src/adapters/cloudflare/db";
import { buildServices } from "../src/adapters/cloudflare/services";
import type { Env } from "../src/env";
import { sessionCookieOf } from "./helpers";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const KEY = "0123456789abcdef".repeat(4);
const password = "correct-horse-battery-staple";

function appWith(options: {
  fetchFn?: typeof fetch;
  queue?: { send(body: AttributionQueueMessage): Promise<unknown> };
  noQueue?: boolean;
  noCredentialKey?: boolean;
} = {}) {
  const base = buildServices({ ...testEnv, CREDENTIAL_KEY: KEY });
  return createApp(() => ({
    ...base,
    db,
    ...(options.noCredentialKey === true
      ? { config: { ...base.config, credentialKey: undefined } }
      : {}),
    ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
    queues: {
      ...base.queues,
      ...(options.noQueue === true ? { attribution: undefined } : {}),
      ...(options.queue === undefined
        ? {}
        : { attribution: options.queue as never }),
    },
  }));
}

async function register(
  app: ReturnType<typeof appWith>,
  email = "a@example.com",
) {
  const response = await app.request(
    "https://example.com/v1/auth/register",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "A", email, password }),
    },
    testEnv as unknown as Record<string, unknown>,
  );
  expect(response.status).toBe(200);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email));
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
  status?: "open" | "attributed" | "fixing" | "verified" | "closed";
  rootCauseCategory?: string | null;
  rootCauseSummary?: string | null;
  recommendation?: string | null;
  suggested?: string[];
  linkedRulesetVersion?: string | null;
  affectedPv?: number;
  caseCount?: number;
}) {
  await db.insert(problemClusters).values({
    id: input.id,
    tenantId: input.tenantId,
    clusterKey: `ck_${input.id}`,
    title: `Cluster ${input.id}`,
    status: input.status ?? "open",
    signalBucket: "low_relevance",
    rootCauseCategory: (input.rootCauseCategory ?? null) as never,
    rootCauseSummary: input.rootCauseSummary ?? null,
    recommendation: input.recommendation ?? null,
    suggestedMergeClusterIdsJson:
      input.suggested === undefined ? null : JSON.stringify(input.suggested),
    linkedRulesetVersion: input.linkedRulesetVersion ?? null,
    affectedPv: input.affectedPv ?? 0,
    caseCount: input.caseCount ?? 0,
  });
}

async function seedCase(input: {
  id: string;
  tenantId: string;
  clusterId: string;
  status?: CaseStatus;
}) {
  const query = `query ${input.id}`;
  await db.insert(cases).values({
    id: input.id,
    tenantId: input.tenantId,
    query,
    queryHash: await computeQueryHash(query),
    source: "manual",
    status: input.status ?? "new",
    severity: "medium",
    signalType: "low_relevance",
    clusterId: input.clusterId,
  });
}

async function seedRulePilotLink(
  tenantId: string,
  endpoint = "https://rulepilot.example.com",
  secret = "rp-secret",
): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: KEY });
  if (key === null) throw new Error("missing key");
  await db.insert(sisterLinks).values({
    id: "link-1",
    tenantId,
    type: "rulepilot",
    name: "RulePilot",
    endpoint,
    tokenEncrypted: await encryptCredential(key, secret),
    enabled: true,
  });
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
  await db.delete(clusterHandoffs);
  await db.delete(problemClusters);
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
  await db.delete(memberships);
  await db.delete(users);
  await db.delete(tenants);
  await db.delete(setupState);
});

describe("AI cluster attention and suggestions", () => {
  it("returns only valid merge suggestions and the latest handoff", async () => {
    const app = appWith();
    const session = await register(app);
    await seedCluster({
      id: "clu_a",
      tenantId: session.tenantId,
      status: "open",
      rootCauseCategory: "synonym",
      recommendation: "补充同义词",
      suggested: ["clu_b", "clu_closed", "clu_missing", "clu_a"],
      affectedPv: 50,
    });
    await seedCluster({
      id: "clu_b",
      tenantId: session.tenantId,
      status: "open",
      affectedPv: 20,
    });
    await seedCluster({
      id: "clu_closed",
      tenantId: session.tenantId,
      status: "closed",
    });
    await db.insert(clusterHandoffs).values({
      id: "hnd_1",
      tenantId: session.tenantId,
      clusterId: "clu_a",
      idempotencyKey: "idem-1",
      deliveryId: "delivery-1",
      status: "sent",
      requestHash: "hash",
      upstreamStatus: 202,
      workbenchUrl: "https://rulepilot.example.com/workbench",
    });

    const response = await app.request(
      "https://example.com/v1/clusters/clu_a",
      { headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      recommendation: "补充同义词",
      suggested_merge_cluster_ids: ["clu_b"],
      last_handoff: {
        handoff_id: "hnd_1",
        status: "sent",
        workbench_url: "https://rulepilot.example.com/workbench",
      },
    });
    expect(body.suggested_merge_clusters).toEqual([
      expect.objectContaining({
        cluster_id: "clu_b",
        title: "Cluster clu_b",
        status: "open",
        affected_pv: 20,
      }),
    ]);
  });

  it("filters lists by attention and reports dashboard counts", async () => {
    const app = appWith();
    const session = await register(app);
    await seedCluster({
      id: "clu_pending",
      tenantId: session.tenantId,
      status: "open",
      rootCauseCategory: "recall",
      recommendation: "修复召回",
      suggested: ["clu_target"],
      affectedPv: 30,
    });
    await seedCluster({
      id: "clu_target",
      tenantId: session.tenantId,
      status: "open",
      affectedPv: 10,
    });
    await seedCluster({
      id: "clu_sent",
      tenantId: session.tenantId,
      status: "attributed",
      rootCauseCategory: "data",
      affectedPv: 5,
    });
    await db.insert(clusterHandoffs).values({
      id: "hnd_sent",
      tenantId: session.tenantId,
      clusterId: "clu_sent",
      idempotencyKey: "idem-sent",
      deliveryId: "delivery-sent",
      status: "sent",
      requestHash: "hash",
      upstreamStatus: 202,
    });

    const list = async (attention: string) => {
      const response = await app.request(
        `https://example.com/v1/clusters?attention=${attention}`,
        { headers: { cookie: session.cookie } },
        testEnv as unknown as Record<string, unknown>,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        clusters: { cluster_id: string }[];
      };
      return body.clusters.map((cluster) => cluster.cluster_id);
    };

    expect(await list("pending_attribution")).toEqual(["clu_pending"]);
    expect(await list("merge_suggestion")).toEqual(["clu_pending"]);
    expect(await list("handoff_sent")).toEqual(["clu_sent"]);

    const dashboard = await app.request(
      "https://example.com/v1/dashboard",
      { headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(await dashboard.json()).toMatchObject({
      pending_attribution_clusters: 1,
      merge_suggestion_clusters: 1,
      handoff_sent_clusters: 1,
    });
  });

  it("edits and clears recommendations, and rejection clears the proposal", async () => {
    const app = appWith();
    const session = await register(app);
    await seedCluster({
      id: "clu_edit",
      tenantId: session.tenantId,
      status: "attributed",
      rootCauseCategory: "synonym",
      rootCauseSummary: "summary",
      recommendation: "old",
      suggested: ["clu_other"],
    });
    await seedCluster({
      id: "clu_other",
      tenantId: session.tenantId,
      status: "open",
    });

    const patch = (body: unknown) =>
      app.request(
        "https://example.com/v1/clusters/clu_edit",
        {
          method: "PATCH",
          headers: {
            cookie: session.cookie,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        },
        testEnv as unknown as Record<string, unknown>,
      );

    const edited = await patch({
      recommendation: "new",
      suggested_merge_cluster_ids: ["clu_other"],
    });
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({
      recommendation: "new",
      suggested_merge_cluster_ids: ["clu_other"],
    });

    const rejected = await patch({ status: "open" });
    expect(rejected.status).toBe(200);
    expect(await rejected.json()).toMatchObject({
      status: "open",
      root_cause_category: null,
      root_cause_summary: null,
      confidence: null,
      recommendation: null,
      suggested_merge_cluster_ids: [],
    });
    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "cluster.attribution_rejected"));
    expect(audit?.detail).toContain("new");
  });
});

describe("cluster handoff", () => {
  it("sends a signed handoff and records it", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({ ok: true, workbench_url: "/workbench/1" }),
        { status: 202, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const app = appWith({ fetchFn });
    const session = await register(app);
    await seedCluster({
      id: "clu_push",
      tenantId: session.tenantId,
      status: "attributed",
      rootCauseCategory: "synonym",
      rootCauseSummary: "summary",
      recommendation: "补充同义词",
      affectedPv: 88,
      caseCount: 2,
    });
    await seedRulePilotLink(session.tenantId);

    const response = await app.request(
      "https://example.com/v1/clusters/clu_push/push",
      {
        method: "POST",
        headers: {
          cookie: session.cookie,
          "Idempotency-Key": "idem-push",
        },
      },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(response.status).toBe(202);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      cluster_id: "clu_push",
      status: "sent",
      upstream_status: 202,
      workbench_url: "/workbench/1",
      idempotency_key: "idem-push",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://rulepilot.example.com/v1/webhooks/caseloop",
    );
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["x-caseloop-event"]).toBe("cluster.handoff");
    expect(headers["x-caseloop-delivery-id"]).toBe(String(body.handoff_id));
    const raw = String(calls[0]?.init.body);
    const key = await loadCredentialKey({ CREDENTIAL_KEY: KEY });
    const secret = await decryptCredential(key!, await (async () => {
      const [link] = await db.select().from(sisterLinks);
      return link!.tokenEncrypted!;
    })());
    expect(headers["x-caseloop-signature"]).toBe(
      `sha256=${await hmacSha256Hex(secret, raw)}`,
    );
    const payload = JSON.parse(raw) as Record<string, unknown>;
    expect(payload).toMatchObject({
      event: "cluster.handoff",
      cluster_id: "clu_push",
      title: "Cluster clu_push",
      root_cause_category: "synonym",
      recommendation: "补充同义词",
      affected_pv: 88,
      case_count: 2,
      triggered_by: session.userId,
    });
    expect(typeof payload.triggered_at).toBe("string");

    const [record] = await db.select().from(clusterHandoffs);
    expect(record).toMatchObject({
      clusterId: "clu_push",
      status: "sent",
      upstreamStatus: 202,
      workbenchUrl: "/workbench/1",
    });

    // Retrying with the same key returns the stored handoff, no second call.
    const retry = await app.request(
      "https://example.com/v1/clusters/clu_push/push",
      {
        method: "POST",
        headers: {
          cookie: session.cookie,
          "Idempotency-Key": "idem-push",
        },
      },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(retry.status).toBe(202);
    expect(calls).toHaveLength(1);
  });

  it("records a failed upstream call without changing the cluster", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: "boom" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    const app = appWith({ fetchFn });
    const session = await register(app);
    await seedCluster({
      id: "clu_fail",
      tenantId: session.tenantId,
      status: "attributed",
      rootCauseCategory: "recall",
      affectedPv: 12,
    });
    await seedRulePilotLink(session.tenantId);

    const response = await app.request(
      "https://example.com/v1/clusters/clu_fail/push",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "upstream_error" });
    const [record] = await db.select().from(clusterHandoffs);
    expect(record).toMatchObject({
      status: "failed",
      upstreamStatus: 500,
      errorCode: "upstream_error",
    });
    const [cluster] = await db
      .select()
      .from(problemClusters)
      .where(eq(problemClusters.id, "clu_fail"));
    expect(cluster?.status).toBe("attributed");
  });

  it("fails closed without a credential key", async () => {
    const app = appWith({ noCredentialKey: true });
    const session = await register(app);
    await seedCluster({
      id: "clu_nokey",
      tenantId: session.tenantId,
      status: "attributed",
    });
    await seedRulePilotLink(session.tenantId);

    const response = await app.request(
      "https://example.com/v1/clusters/clu_nokey/push",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "encryption_not_configured",
    });
  });

  it("fails closed without a link and hides the action from viewers", async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    const app = appWith({ fetchFn });
    const session = await register(app);
    await seedCluster({
      id: "clu_nolink",
      tenantId: session.tenantId,
      status: "attributed",
    });

    const missing = await app.request(
      "https://example.com/v1/clusters/clu_nolink/push",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({
      error: "integration_not_configured",
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await db.select().from(clusterHandoffs)).toHaveLength(0);

    await db
      .update(memberships)
      .set({ role: "viewer" })
      .where(eq(memberships.userId, session.userId));
    await seedRulePilotLink(session.tenantId);
    const forbidden = await app.request(
      "https://example.com/v1/clusters/clu_nolink/push",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(forbidden.status).toBe(403);
  });
});

describe("forced cluster attribution", () => {
  it("enqueues below the threshold and degrades without a queue", async () => {
    const sent: AttributionQueueMessage[] = [];
    const app = appWith({
      queue: {
        async send(body: AttributionQueueMessage) {
          sent.push(body);
        },
      },
    });
    const session = await register(app);
    await seedCluster({
      id: "clu_force",
      tenantId: session.tenantId,
      status: "open",
      caseCount: 2,
      affectedPv: 2,
    });
    await seedCase({
      id: "cas_force_1",
      tenantId: session.tenantId,
      clusterId: "clu_force",
    });
    await seedCase({
      id: "cas_force_2",
      tenantId: session.tenantId,
      clusterId: "clu_force",
    });

    const forced = await app.request(
      "https://example.com/v1/clusters/clu_force/attribution",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(forced.status).toBe(202);
    expect(await forced.json()).toEqual({ enqueued: true });
    expect(sent).toEqual([
      { kind: "cluster", clusterId: "clu_force", tenantId: session.tenantId },
    ]);

    const noQueue = appWith({ noQueue: true });
    await seedCluster({
      id: "clu_noqueue",
      tenantId: session.tenantId,
      status: "open",
      caseCount: 2,
    });
    const degraded = await noQueue.request(
      "https://example.com/v1/clusters/clu_noqueue/attribution",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(degraded.status).toBe(200);
    expect(await degraded.json()).toEqual({ enqueued: false });
  });

  it("rejects closed clusters and viewers", async () => {
    const app = appWith();
    const session = await register(app);
    await seedCluster({
      id: "clu_closed_attr",
      tenantId: session.tenantId,
      status: "closed",
    });
    const closed = await app.request(
      "https://example.com/v1/clusters/clu_closed_attr/attribution",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(closed.status).toBe(409);

    await db
      .update(memberships)
      .set({ role: "viewer" })
      .where(eq(memberships.userId, session.userId));
    const forbidden = await app.request(
      "https://example.com/v1/clusters/clu_closed_attr/attribution",
      { method: "POST", headers: { cookie: session.cookie } },
      testEnv as unknown as Record<string, unknown>,
    );
    expect(forbidden.status).toBe(403);
  });
});
