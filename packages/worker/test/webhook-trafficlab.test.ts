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
const tenantId = "tenant-tl";
const secret = "tl-webhook-secret";

function appWith(overrides: Partial<CoreServices> = {}) {
  const base = buildServices(baseEnv);
  return createApp(() => ({ ...base, ...overrides }));
}

async function seedLink(config: Record<string, unknown> = {}): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: HEX_KEY });
  if (key === null) throw new Error("test key missing");
  await db.insert(sisterLinks).values({
    id: crypto.randomUUID(),
    tenantId,
    type: "trafficlab",
    name: "TrafficLab",
    endpoint: "https://tl.example.com",
    tokenEncrypted: await encryptCredential(key, secret),
    configJson: JSON.stringify(config),
    enabled: true,
  });
}

async function seedCluster(
  id: string,
  status: ClusterStatus,
  linked: { experimentId?: string; rulesetVersion?: string } = {},
): Promise<void> {
  await db.insert(problemClusters).values({
    id,
    tenantId,
    clusterKey: `ck_${id}`,
    title: `Cluster ${id}`,
    status,
    signalBucket: "low_relevance",
    affectedPv: 0,
    linkedExperimentId: linked.experimentId ?? null,
    linkedRulesetVersion: linked.rulesetVersion ?? null,
  });
}

async function seedCase(input: {
  id: string;
  status: CaseStatus;
  experimentId?: string;
  rulesetVersion?: string;
}): Promise<void> {
  await db.insert(cases).values({
    id: input.id,
    tenantId,
    query: `query ${input.id}`,
    queryHash: await computeQueryHash(`query ${input.id}`),
    source: "manual",
    status: input.status,
    severity: "medium",
    signalType: "low_relevance",
    affectedPv: 10,
    linkedExperimentId: input.experimentId ?? null,
    linkedRulesetVersion: input.rulesetVersion ?? null,
  });
}

function concluded(overrides: Record<string, unknown> = {}) {
  return {
    event: "experiment.concluded",
    experiment_id: "exp_101",
    experiment_name: "同义词扩展实验-v13",
    status: "concluded",
    decision: "rollout",
    variant_key: "treatment_a",
    ruleset_version: "rp-main-v13",
    reason: "CTR +3.2%",
    config_version: 4,
    human_confirmed: true,
    concluded_at: "2026-12-13T10:00:00Z",
    ...overrides,
  };
}

async function deliver(
  body: unknown,
  deliveryId = "tl-delivery-1",
): Promise<Response> {
  const raw = JSON.stringify(body);
  return appWith().request(
    "https://example.com/v1/webhooks/trafficlab",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-trafficlab-signature": `sha256=${await hmacSha256Hex(secret, raw)}`,
        "x-trafficlab-delivery-id": deliveryId,
        "x-trafficlab-event": "experiment.concluded",
      },
      body: raw,
    },
    baseEnv as unknown as Record<string, unknown>,
  );
}

async function statusOf(id: string): Promise<CaseStatus> {
  const [row] = await db.select().from(cases).where(eq(cases.id, id));
  if (row === undefined) throw new Error(`missing case ${id}`);
  return row.status;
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

describe("POST /v1/webhooks/trafficlab", () => {
  it("verifies linked items on a confirmed rollout", async () => {
    await seedLink();
    await seedCase({
      id: "cas_01",
      status: "fixing",
      experimentId: "exp_101",
    });
    await seedCluster("clu_01", "fixing", { experimentId: "exp_101" });

    const response = await deliver(concluded());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true });

    expect(await statusOf("cas_01")).toBe("verified");
    const [cluster] = await db.select().from(problemClusters);
    expect(cluster.status).toBe("verified");

    const events = await db.select().from(caseEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ toStatus: "verified" });
    expect(
      (await db.select().from(auditLogs)).some(
        (row) => row.action === "webhook.trafficlab",
      ),
    ).toBe(true);
  });

  it("closes verified items when the link enables auto_close_verified", async () => {
    await seedLink({ auto_close_verified: true });
    await seedCase({ id: "cas_01", status: "fixing", experimentId: "exp_101" });

    expect((await deliver(concluded())).status).toBe(200);
    expect(await statusOf("cas_01")).toBe("closed");
  });

  it("matches by linked ruleset version when the experiment id differs", async () => {
    await seedLink();
    await seedCase({
      id: "cas_01",
      status: "fixing",
      rulesetVersion: "rp-main-v13",
    });
    await seedCluster("clu_01", "fixing", { rulesetVersion: "rp-main-v13" });

    expect(
      (await deliver(concluded({ experiment_id: "exp_other" }))).status,
    ).toBe(200);
    expect(await statusOf("cas_01")).toBe("verified");
    const [cluster] = await db.select().from(problemClusters);
    expect(cluster.status).toBe("verified");
  });

  it("returns closed items to attributed on rollback with an audit event", async () => {
    await seedLink();
    await seedCase({ id: "cas_01", status: "closed", experimentId: "exp_101" });
    await seedCluster("clu_01", "closed", { experimentId: "exp_101" });

    expect(
      (await deliver(concluded({ decision: "rollback" }))).status,
    ).toBe(200);
    expect(await statusOf("cas_01")).toBe("attributed");
    const [cluster] = await db.select().from(problemClusters);
    expect(cluster.status).toBe("attributed");

    const events = await db.select().from(caseEvents);
    expect(events[0]?.payload).toContain("experiment_rollback");
  });

  it("ignores unconfirmed or non-terminal conclusions", async () => {
    await seedLink();
    await seedCase({ id: "cas_01", status: "fixing", experimentId: "exp_101" });

    const unconfirmed = await deliver(
      concluded({ human_confirmed: false }),
      "tl-delivery-2",
    );
    expect(unconfirmed.status).toBe(200);
    expect(await statusOf("cas_01")).toBe("fixing");

    const extend = await deliver(
      concluded({ decision: "extend" }),
      "tl-delivery-3",
    );
    expect(extend.status).toBe(200);
    expect(await statusOf("cas_01")).toBe("fixing");
    expect(await db.select().from(webhookDeliveries)).toHaveLength(2);
  });

  it("only records events for non-terminal decisions when all_decisions is on", async () => {
    await seedLink({ all_decisions: true });
    await seedCase({ id: "cas_01", status: "fixing", experimentId: "exp_101" });

    const response = await deliver(
      concluded({ decision: "investigate" }),
      "tl-delivery-4",
    );
    expect(response.status).toBe(200);
    expect(await statusOf("cas_01")).toBe("fixing");
    expect(await db.select().from(webhookDeliveries)).toHaveLength(1);
    expect(
      (await db.select().from(auditLogs)).some(
        (row) =>
          row.action === "webhook.trafficlab" &&
          String(row.detail).includes("investigate"),
      ),
    ).toBe(true);
  });

  it("is idempotent and rejects mismatched payloads", async () => {
    await seedLink();
    await seedCase({ id: "cas_01", status: "fixing", experimentId: "exp_101" });

    expect((await deliver(concluded())).status).toBe(200);
    const duplicate = await deliver(concluded());
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ duplicate: true });
    expect(await db.select().from(caseEvents)).toHaveLength(1);

    const mismatch = await deliver(
      concluded({ decision: "rollback" }),
      "tl-delivery-1",
    );
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: "payload_mismatch" });
  });

  it("rejects missing delivery ids and invalid signatures", async () => {
    await seedLink();
    const body = concluded();
    const raw = JSON.stringify(body);

    const missing = await appWith().request(
      "https://example.com/v1/webhooks/trafficlab",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-trafficlab-signature": `sha256=${await hmacSha256Hex(secret, raw)}`,
        },
        body: raw,
      },
      baseEnv as unknown as Record<string, unknown>,
    );
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "missing_delivery_id" });

    const invalid = await appWith().request(
      "https://example.com/v1/webhooks/trafficlab",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-trafficlab-signature": "sha256=deadbeef",
          "x-trafficlab-delivery-id": "tl-delivery-9",
        },
        body: raw,
      },
      baseEnv as unknown as Record<string, unknown>,
    );
    expect(invalid.status).toBe(401);
    expect(await invalid.json()).toEqual({ error: "invalid_signature" });
  });
});
