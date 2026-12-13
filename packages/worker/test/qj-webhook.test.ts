/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import { encryptCredential, loadCredentialKey } from "@caseloop/core/crypto/credentials";
import type { CoreServices } from "@caseloop/core/runtime/services";
import type { IngestQueueMessage } from "@caseloop/core/queues";
import { createDb } from "../src/adapters/cloudflare/db";
import { buildServices } from "../src/adapters/cloudflare/services";
import {
  auditLogs,
  caseEvents,
  cases,
  problemClusters,
  sisterLinks,
  snapshots,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import { hmacSha256Hex } from "@caseloop/core/webhooks/signature";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const HEX_KEY = "0123456789abcdef".repeat(4);
const tenantId = "tenant-qj-webhook";
const secret = "qj-webhook-secret";

const baseEnv: Env = { ...testEnv, CREDENTIAL_KEY: HEX_KEY };

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function seedQjLink(projectId = "proj_01"): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: HEX_KEY });
  if (key === null) throw new Error("test key missing");
  await db.insert(sisterLinks).values({
    id: crypto.randomUUID(),
    tenantId,
    type: "queryjudge",
    name: "QueryJudge",
    endpoint: "https://qj.example.com",
    tokenEncrypted: await encryptCredential(key, secret),
    configJson: JSON.stringify({
      project_id: projectId,
      default_max_score: 1.5,
    }),
    enabled: true,
  });
}

function appWith(overrides: Partial<CoreServices> = {}) {
  const base = buildServices(baseEnv);
  return createApp(() => ({ ...base, ...overrides }));
}

async function postWebhook(
  body: unknown,
  headers: Record<string, string> = {},
  app = appWith(),
): Promise<Response> {
  const raw = JSON.stringify(body);
  return app.request(
    "https://example.com/v1/webhooks/queryjudge",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...headers,
      },
      body: raw,
    },
    baseEnv as unknown as Record<string, unknown>,
  );
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    event: "round.completed",
    project_id: "proj_01",
    round_id: "rnd_01",
    completed_at: "2026-12-13T05:00:00Z",
    low_score_max_score: 1.2,
    low_score_query_count: 1,
    ...overrides,
  };
}

async function signature(body: unknown): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, JSON.stringify(body))}`;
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
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
});

describe("POST /v1/webhooks/queryjudge", () => {
  it("verifies the signature, pulls synchronously without a queue and records the delivery", async () => {
    await seedQjLink();
    const urls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse({
        queries: [
          {
            query_id: "q_01",
            query: "苹果16",
            daily_pv: 12,
            symptom_tags: ["category_mismatch"],
            reasons: ["配件排前"],
            top_k_items: [],
          },
        ],
        next_cursor: null,
      });
    }) as typeof fetch;

    const body = payload();
    const response = await postWebhook(
      body,
      {
        "x-qj-signature": await signature(body),
        "x-qj-delivery-id": "delivery-1",
      },
      appWith({ fetchFn, queues: {} }),
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true });
    expect(urls[0]).toContain("max_score=1.2");
    expect(await db.select().from(cases)).toHaveLength(1);
    // One per pulled item plus the round.completed delivery itself.
    const deliveries = await db.select().from(webhookDeliveries);
    expect(deliveries).toHaveLength(2);
    expect(deliveries.some((row) => row.eventType === "round.completed")).toBe(
      true,
    );
  });

  it("is idempotent for the same delivery id and rejects payload mismatches", async () => {
    await seedQjLink();
    const fetchFn = (async () =>
      jsonResponse({ queries: [], next_cursor: null })) as typeof fetch;

    const body = payload();
    const headers = {
      "x-qj-signature": await signature(body),
      "x-qj-delivery-id": "delivery-2",
    };
    expect(
      (await postWebhook(body, headers, appWith({ fetchFn, queues: {} }))).status,
    ).toBe(202);

    const duplicate = await postWebhook(
      body,
      headers,
      appWith({ fetchFn, queues: {} }),
    );
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ duplicate: true });

    const changed = { ...body, round_id: "rnd_other" };
    const mismatch = await postWebhook(
      changed,
      {
        "x-qj-signature": await signature(changed),
        "x-qj-delivery-id": "delivery-2",
      },
      appWith({ fetchFn, queues: {} }),
    );
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: "payload_mismatch" });
  });

  it("enqueues CASE_INGEST when the binding is present", async () => {
    await seedQjLink();
    const sent: IngestQueueMessage[] = [];
    const ingestQueue = {
      async send(message: IngestQueueMessage) {
        sent.push(message);
      },
    };

    const body = payload();
    const response = await postWebhook(
      body,
      {
        "x-qj-signature": await signature(body),
        "x-qj-delivery-id": "delivery-3",
      },
      appWith({ queues: { ingest: ingestQueue } }),
    );

    expect(response.status).toBe(202);
    expect(sent).toEqual([
      {
        tenantId,
        roundId: "rnd_01",
        maxScore: 1.2,
        projectId: "proj_01",
      },
    ]);
    expect(await db.select().from(cases)).toHaveLength(0);
    expect(await db.select().from(webhookDeliveries)).toHaveLength(1);
  });

  it("rejects missing delivery id, invalid signatures and unknown links", async () => {
    await seedQjLink();
    const body = payload();

    const missing = await postWebhook(body, {
      "x-qj-signature": await signature(body),
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "missing_delivery_id" });

    const badSignature = await postWebhook(body, {
      "x-qj-signature": "sha256=deadbeef",
      "x-qj-delivery-id": "delivery-4",
    });
    expect(badSignature.status).toBe(401);
    expect(await badSignature.json()).toEqual({ error: "invalid_signature" });

    await db.delete(sisterLinks);
    const unknownProject = payload({ project_id: "proj_missing" });
    const noLink = await postWebhook(unknownProject, {
      "x-qj-signature": await signature(unknownProject),
      "x-qj-delivery-id": "delivery-5",
    });
    expect(noLink.status).toBe(401);
    expect(await db.select().from(webhookDeliveries)).toHaveLength(0);
  });

  it("does not record a delivery when the synchronous pull fails", async () => {
    await seedQjLink();
    const fetchFn = (async () =>
      jsonResponse({ error: "unavailable" }, 503)) as typeof fetch;

    const body = payload();
    const response = await postWebhook(
      body,
      {
        "x-qj-signature": await signature(body),
        "x-qj-delivery-id": "delivery-6",
      },
      appWith({ fetchFn, queues: {} }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "ingest_unavailable" });
    expect(await db.select().from(webhookDeliveries)).toHaveLength(0);
  });
});
