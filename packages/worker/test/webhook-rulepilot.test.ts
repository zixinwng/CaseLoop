/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import {
  encryptCredential,
  loadCredentialKey,
} from "@caseloop/core/crypto/credentials";
import { computeQueryHash } from "@caseloop/core/domain/query-hash";
import type { CoreServices } from "@caseloop/core/runtime/services";
import {
  auditLogs,
  caseEvents,
  cases,
  problemClusters,
  sisterLinks,
  webhookDeliveries,
  type CaseStatus,
  type ClusterStatus,
} from "@caseloop/core/db/schema";
import { hmacSha256Hex } from "@caseloop/core/webhooks/signature";
import { createDb } from "../src/adapters/cloudflare/db";
import { buildServices } from "../src/adapters/cloudflare/services";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const HEX_KEY = "0123456789abcdef".repeat(4);
const baseEnv: Env = { ...testEnv, CREDENTIAL_KEY: HEX_KEY };
const tenantId = "tenant-rp";
const secret = "rp-webhook-secret";

function appWith(overrides: Partial<CoreServices> = {}) {
  const base = buildServices(baseEnv);
  return createApp(() => ({ ...base, ...overrides }));
}

async function seedLink(enabled = true): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: HEX_KEY });
  if (key === null) throw new Error("test key missing");
  await db.insert(sisterLinks).values({
    id: crypto.randomUUID(),
    tenantId,
    type: "rulepilot",
    name: "RulePilot",
    endpoint: "https://rp.example.com",
    tokenEncrypted: await encryptCredential(key, secret),
    configJson: null,
    enabled,
  });
}

async function seedCluster(
  id: string,
  status: ClusterStatus,
  affectedPv = 0,
): Promise<void> {
  await db.insert(problemClusters).values({
    id,
    tenantId,
    clusterKey: `ck_${id}`,
    title: `Cluster ${id}`,
    status,
    signalBucket: "low_relevance",
    affectedPv,
    caseCount: 0,
  });
}

async function seedCase(input: {
  id: string;
  query: string;
  status: CaseStatus;
  clusterId?: string;
  linkedRulesetVersion?: string;
}): Promise<void> {
  await db.insert(cases).values({
    id: input.id,
    tenantId,
    query: input.query,
    queryHash: await computeQueryHash(input.query),
    source: "manual",
    status: input.status,
    severity: "medium",
    signalType: "low_relevance",
    affectedPv: 10,
    clusterId: input.clusterId ?? null,
    linkedRulesetVersion: input.linkedRulesetVersion ?? null,
  });
}

function published(overrides: Record<string, unknown> = {}) {
  return {
    event: "ruleset.published",
    ruleset_id: "rs_main",
    ruleset_version: "rp-main-v13",
    target: "trafficlab",
    cluster_ids: ["clu_01"],
    case_ids: [],
    published_at: "2026-12-13T06:00:00Z",
    ...overrides,
  };
}

async function post(
  body: unknown,
  headers: Record<string, string>,
): Promise<Response> {
  return appWith().request(
    "https://example.com/v1/webhooks/rulepilot",
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    },
    baseEnv as unknown as Record<string, unknown>,
  );
}

async function deliver(
  body: unknown,
  deliveryId: string,
  overrides: Record<string, string> = {},
): Promise<Response> {
  const signature = `sha256=${await hmacSha256Hex(secret, JSON.stringify(body))}`;
  return post(body, {
    "x-searchlab-signature": signature,
    "x-searchlab-delivery-id": deliveryId,
    ...overrides,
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
  await db.delete(caseEvents);
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
});

describe("POST /v1/webhooks/rulepilot", () => {
  it("links clusters and member cases and advances them to fixing", async () => {
    await seedLink();
    await seedCluster("clu_01", "open", 100);
    await seedCase({
      id: "cas_01",
      query: "iphone16pro",
      status: "attributed",
      clusterId: "clu_01",
    });

    const response = await deliver(published(), "rp-delivery-1");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true });

    const [cluster] = await db
      .select()
      .from(problemClusters)
      .where(eq(problemClusters.id, "clu_01"));
    expect(cluster).toMatchObject({
      status: "fixing",
      linkedRulesetVersion: "rp-main-v13",
    });

    const [caseRow] = await db
      .select()
      .from(cases)
      .where(eq(cases.id, "cas_01"));
    expect(caseRow).toMatchObject({
      status: "fixing",
      linkedRulesetVersion: "rp-main-v13",
    });

    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, "cas_01"));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "transition",
      fromStatus: "attributed",
      toStatus: "fixing",
    });

    const audits = await db.select().from(auditLogs);
    expect(audits.some((row) => row.action === "webhook.rulepilot")).toBe(true);
    const [delivery] = await db.select().from(webhookDeliveries);
    expect(delivery).toMatchObject({
      deliveryId: "rp-delivery-1",
      eventType: "ruleset.published",
    });
  });

  it("includes explicit case_ids outside the listed clusters", async () => {
    await seedLink();
    await seedCluster("clu_01", "attributed");
    await seedCase({
      id: "cas_01",
      query: "耳机",
      status: "attributed",
      clusterId: "clu_01",
    });
    await seedCase({ id: "cas_02", query: "音箱", status: "attributed" });

    const response = await deliver(
      published({ case_ids: ["cas_02"] }),
      "rp-delivery-2",
    );
    expect(response.status).toBe(200);

    const [explicit] = await db
      .select()
      .from(cases)
      .where(eq(cases.id, "cas_02"));
    expect(explicit).toMatchObject({
      status: "fixing",
      linkedRulesetVersion: "rp-main-v13",
    });
  });

  it("is idempotent for a replayed delivery", async () => {
    await seedLink();
    await seedCluster("clu_01", "open");
    await seedCase({
      id: "cas_01",
      query: "iphone",
      status: "attributed",
      clusterId: "clu_01",
    });

    expect((await deliver(published(), "rp-delivery-3")).status).toBe(200);
    const duplicate = await deliver(published(), "rp-delivery-3");
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ duplicate: true });

    const events = await db.select().from(caseEvents);
    expect(events).toHaveLength(1);
    expect(await db.select().from(webhookDeliveries)).toHaveLength(1);
  });

  it("returns linked items to attributed on rollback, keeping closed items", async () => {
    await seedLink();
    await seedCluster("clu_01", "fixing");
    await seedCluster("clu_02", "closed");
    await seedCase({
      id: "cas_01",
      query: "a",
      status: "fixing",
      clusterId: "clu_01",
      linkedRulesetVersion: "rp-main-v13",
    });
    await seedCase({
      id: "cas_02",
      query: "b",
      status: "verified",
      clusterId: "clu_01",
      linkedRulesetVersion: "rp-main-v13",
    });
    await seedCase({
      id: "cas_03",
      query: "c",
      status: "closed",
      clusterId: "clu_02",
      linkedRulesetVersion: "rp-main-v13",
    });

    const response = await deliver(
      published({
        event: "ruleset.rolled_back",
        cluster_ids: ["clu_01", "clu_02"],
      }),
      "rp-delivery-4",
    );
    expect(response.status).toBe(200);

    const rows = await db.select().from(cases);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get("cas_01")?.status).toBe("attributed");
    expect(byId.get("cas_02")?.status).toBe("attributed");
    expect(byId.get("cas_03")?.status).toBe("closed");
    for (const row of rows) {
      expect(row.linkedRulesetVersion).toBe("rp-main-v13");
    }

    const clusters = await db.select().from(problemClusters);
    const clusterById = new Map(clusters.map((row) => [row.id, row]));
    expect(clusterById.get("clu_01")?.status).toBe("attributed");
    expect(clusterById.get("clu_02")?.status).toBe("closed");
  });

  it("rejects missing delivery ids, bad signatures and payload mismatches", async () => {
    await seedLink();
    const body = published();

    const missing = await post(body, {
      "x-searchlab-signature": `sha256=${await hmacSha256Hex(
        secret,
        JSON.stringify(body),
      )}`,
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "missing_delivery_id" });

    const badSignature = await post(body, {
      "x-searchlab-signature": "sha256=deadbeef",
      "x-searchlab-delivery-id": "rp-delivery-5",
    });
    expect(badSignature.status).toBe(401);
    expect(await badSignature.json()).toEqual({ error: "invalid_signature" });

    expect((await deliver(body, "rp-delivery-6")).status).toBe(200);
    const changed = { ...body, ruleset_version: "rp-main-v14" };
    const mismatch = await deliver(changed, "rp-delivery-6");
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: "payload_mismatch" });
  });

  it("acknowledges unknown events without mutating state", async () => {
    await seedLink();
    await seedCluster("clu_01", "open");

    const response = await deliver(
      { event: "ruleset.scheduled", cluster_ids: ["clu_01"] },
      "rp-delivery-7",
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: true });

    const [cluster] = await db.select().from(problemClusters);
    expect(cluster.status).toBe("open");
    expect(await db.select().from(webhookDeliveries)).toHaveLength(1);
  });

  it("returns 401 when no enabled RulePilot link exists", async () => {
    const response = await deliver(published(), "rp-delivery-8");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_signature" });
    // A signature scan cannot resolve a tenant, so nothing is recorded.
    expect(await db.select().from(webhookDeliveries)).toHaveLength(0);
  });
});
