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

async function seedCase(input: {
  id: string;
  tenantId: string;
  status?: CaseStatus;
  clusterId?: string | null;
}): Promise<void> {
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
    affectedPv: 10,
    clusterId: input.clusterId ?? null,
  });
}

async function seedCluster(
  id: string,
  tenantId: string,
  status: ClusterStatus = "open",
): Promise<void> {
  await db.insert(problemClusters).values({
    id,
    tenantId,
    clusterKey: `ck_${id}`,
    title: `Cluster ${id}`,
    status,
    signalBucket: "low_relevance",
    affectedPv: 0,
    caseCount: 0,
  });
}

function patchCase(
  id: string,
  body: unknown,
  cookie: string,
): Promise<Response> {
  return Promise.resolve(app.request(
    `https://example.com/v1/cases/${id}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    },
    testEnv as unknown as Record<string, unknown>,
  ));
}

function getCase(id: string, cookie: string): Promise<Response> {
  return Promise.resolve(app.request(
    `https://example.com/v1/cases/${id}`,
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

describe("PATCH /v1/cases/:id", () => {
  it("maps snake_case fields onto case.update and returns the case", async () => {
    const session = await register();
    await seedCase({ id: "cas_01", tenantId: session.tenantId });

    const response = await patchCase(
      "cas_01",
      {
        assignee_id: session.userId,
        severity: "high",
        linked_ruleset_version: "rp-main-v13",
        linked_experiment_id: "exp_101",
      },
      session.cookie,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: "cas_01",
      assigneeId: session.userId,
      severity: "high",
      linkedRulesetVersion: "rp-main-v13",
      linkedExperimentId: "exp_101",
    });

    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "case.update"));
    expect(audit).toBeDefined();
  });

  it("clears nullable fields with an explicit null", async () => {
    const session = await register();
    await seedCase({ id: "cas_01", tenantId: session.tenantId });

    expect(
      (
        await patchCase(
          "cas_01",
          {
            assignee_id: session.userId,
            linked_ruleset_version: "rp-main-v13",
            linked_experiment_id: "exp_101",
          },
          session.cookie,
        )
      ).status,
    ).toBe(200);

    const cleared = await patchCase(
      "cas_01",
      {
        assignee_id: null,
        linked_ruleset_version: null,
        linked_experiment_id: null,
      },
      session.cookie,
    );
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({
      assigneeId: null,
      linkedRulesetVersion: null,
      linkedExperimentId: null,
    });
  });

  it("rejects an empty update with 422 invalid_params", async () => {
    const session = await register();
    await seedCase({ id: "cas_01", tenantId: session.tenantId });

    const response = await patchCase("cas_01", {}, session.cookie);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid_params" });
  });

  it("rejects an assignee outside the tenant with 422 invalid_assignee", async () => {
    const session = await register();
    await seedCase({ id: "cas_01", tenantId: session.tenantId });

    const response = await patchCase(
      "cas_01",
      { assignee_id: "user-missing" },
      session.cookie,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid_assignee" });
  });

  it("moves a case between clusters and recomputes both aggregates", async () => {
    const session = await register();
    await seedCluster("clu_old", session.tenantId);
    await seedCluster("clu_new", session.tenantId);
    await seedCase({
      id: "cas_01",
      tenantId: session.tenantId,
      clusterId: "clu_old",
    });
    await db
      .update(problemClusters)
      .set({ affectedPv: 10, caseCount: 1 })
      .where(eq(problemClusters.id, "clu_old"));

    const response = await patchCase(
      "cas_01",
      { cluster_id: "clu_new" },
      session.cookie,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ clusterId: "clu_new" });

    const rows = await db.select().from(problemClusters);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get("clu_old")).toMatchObject({ affectedPv: 0, caseCount: 0 });
    expect(byId.get("clu_new")).toMatchObject({ affectedPv: 10, caseCount: 1 });
  });

  it("hides foreign cases and rejects foreign clusters", async () => {
    const session = await register();
    await seedCase({ id: "cas_foreign", tenantId: "tenant-other" });
    await seedCluster("clu_foreign", "tenant-other");
    await seedCase({ id: "cas_01", tenantId: session.tenantId });

    expect(
      (await patchCase("cas_foreign", { severity: "low" }, session.cookie))
        .status,
    ).toBe(404);

    const foreignCluster = await patchCase(
      "cas_01",
      { cluster_id: "clu_foreign" },
      session.cookie,
    );
    expect(foreignCluster.status).toBe(422);
    expect(await foreignCluster.json()).toEqual({ error: "invalid_params" });
  });

  it("rejects a malformed linked ruleset version", async () => {
    const session = await register();
    await seedCase({ id: "cas_01", tenantId: session.tenantId });

    const response = await patchCase(
      "cas_01",
      { linked_ruleset_version: "v13" },
      session.cookie,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_params" });
  });
});

describe("GET /v1/cases/:id", () => {
  it("returns the server-provided allowed_transitions", async () => {
    const session = await register();
    await seedCase({
      id: "cas_01",
      tenantId: session.tenantId,
      status: "attributed",
    });

    const response = await getCase("cas_01", session.cookie);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      allowed_transitions: string[];
    };
    expect(body.allowed_transitions).toEqual(["fixing", "triaged"]);
  });

  it("returns 404 for a foreign case", async () => {
    const session = await register();
    await seedCase({ id: "cas_foreign", tenantId: "tenant-other" });

    expect((await getCase("cas_foreign", session.cookie)).status).toBe(404);
  });
});
