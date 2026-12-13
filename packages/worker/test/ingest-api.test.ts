/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import {
  API_TOKEN_PREFIX,
  generateToken,
  hashApiToken,
} from "@caseloop/core/auth/token";
import { encryptCredential, loadCredentialKey } from "@caseloop/core/crypto/credentials";
import { createDb } from "../src/adapters/cloudflare/db";
import { buildServices } from "../src/adapters/cloudflare/services";
import {
  apiTokens,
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
} from "@caseloop/core/db/schema";
import { hmacSha256Hex } from "@caseloop/core/webhooks/signature";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const HEX_KEY = "0123456789abcdef".repeat(4);
const baseEnv: Env = { ...testEnv, CREDENTIAL_KEY: HEX_KEY };
const app = createApp((bindings) =>
  buildServices(bindings as unknown as Env),
);

interface SeededToken {
  tenantId: string;
  token: string;
}

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(
      `https://example.com${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      },
      baseEnv as unknown as Record<string, unknown>,
    ),
  );
}

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

async function seedToken(
  scopes: string[] | null,
  tenantId = crypto.randomUUID(),
): Promise<SeededToken> {
  const userId = crypto.randomUUID();
  const token = `${API_TOKEN_PREFIX}${generateToken()}`;

  await db.insert(tenants).values({ id: tenantId, name: "Ingest team" });
  await db.insert(users).values({
    id: userId,
    email: `${userId}@example.com`,
    name: "Ingest user",
    passwordHash: "unused",
  });
  await db.insert(memberships).values({
    id: crypto.randomUUID(),
    userId,
    tenantId,
    role: "member",
  });
  await db.insert(apiTokens).values({
    id: crypto.randomUUID(),
    tenantId,
    userId,
    name: "ingest token",
    scopes: scopes === null ? null : JSON.stringify(scopes),
    prefix: token.slice(0, 10),
    tokenHash: await hashApiToken(token),
  });

  return { tenantId, token };
}

async function seedHmacLink(
  tenantId: string,
  secret: string,
): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: HEX_KEY });
  if (key === null) throw new Error("test key missing");
  await db.insert(sisterLinks).values({
    id: crypto.randomUUID(),
    tenantId,
    type: "queryjudge",
    name: "HMAC ingest",
    endpoint: "https://qj.example.com",
    tokenEncrypted: await encryptCredential(key, secret),
    configJson: JSON.stringify({ project_id: "proj_hmac" }),
    enabled: true,
  });
}

async function sign(secret: string, raw: string): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, raw)}`;
}

function items(count: number, query = (index: number) => `query ${index}`) {
  return Array.from({ length: count }, (_, index) => ({
    query: query(index),
    signal_type: "low_relevance",
    affected_pv: 10,
  }));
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
  await db.delete(webhookDeliveries);
  await db.delete(sisterLinks);
  await db.delete(apiTokens);
  await db.delete(memberships);
  await db.delete(users);
  await db.delete(tenants);
  await db.delete(setupState);
});

describe("POST /v1/ingest/badcases", () => {
  it("accepts a scoped-token batch and returns the contract counts", async () => {
    const { tenantId, token } = await seedToken(["cases:ingest"]);

    const response = await post(
      "/v1/ingest/badcases",
      {
        source: "online_signal",
        batch_id: "ing_1",
        items: items(3),
      },
      bearer(token),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ingested: number;
      deduplicated: number;
      cluster_ids: string[];
    };
    expect(body).toMatchObject({ ingested: 3, deduplicated: 0 });
    expect(body.cluster_ids.length).toBeGreaterThan(0);

    const rows = await db.select().from(cases);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.tenantId === tenantId)).toBe(true);
  });

  it("accepts a valid HMAC signature and resolves the tenant from the link", async () => {
    const tenantId = crypto.randomUUID();
    const secret = "hmac-ingest-secret";
    await seedHmacLink(tenantId, secret);

    const raw = JSON.stringify({
      source: "online_signal",
      batch_id: "ing_hmac",
      items: items(1, () => "hmac query"),
    });
    const response = await post("/v1/ingest/badcases", raw, {
      "x-searchlab-signature": await sign(secret, raw),
    });
    expect(response.status).toBe(200);

    const [row] = await db.select().from(cases);
    expect(row?.tenantId).toBe(tenantId);
  });

  it("rejects an invalid HMAC signature", async () => {
    await seedHmacLink(crypto.randomUUID(), "correct-secret");
    const raw = JSON.stringify({
      source: "online_signal",
      items: items(1),
    });
    const response = await post("/v1/ingest/badcases", raw, {
      "x-searchlab-signature": "sha256=deadbeef",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_signature" });
    expect(await db.select().from(cases)).toHaveLength(0);
  });

  it("rejects unauthenticated requests", async () => {
    const response = await post("/v1/ingest/badcases", {
      source: "manual",
      items: items(1),
    });
    expect(response.status).toBe(401);
    expect(await db.select().from(cases)).toHaveLength(0);
  });

  it("returns 413 for more than 200 items", async () => {
    const { token } = await seedToken(["cases:ingest"]);
    const response = await post(
      "/v1/ingest/badcases",
      { source: "online_signal", items: items(201) },
      bearer(token),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "batch_too_large" });
    expect(await db.select().from(cases)).toHaveLength(0);
  });

  it("returns 422 with issues for an invalid source or empty batch", async () => {
    const { token } = await seedToken(["cases:ingest"]);

    const badSource = await post(
      "/v1/ingest/badcases",
      { source: "patrol", items: items(1) },
      bearer(token),
    );
    expect(badSource.status).toBe(422);
    expect(await badSource.json()).toMatchObject({ error: "invalid_params" });

    const empty = await post(
      "/v1/ingest/badcases",
      { source: "manual", items: [] },
      bearer(token),
    );
    expect(empty.status).toBe(422);

    const tooLong = await post(
      "/v1/ingest/badcases",
      { source: "manual", items: items(1, () => "x".repeat(501)) },
      bearer(token),
    );
    expect(tooLong.status).toBe(422);
    expect(await db.select().from(cases)).toHaveLength(0);
  });

  it("is idempotent for a repeated batch and rejects payload mismatches", async () => {
    const { token } = await seedToken(["cases:ingest"]);
    const body = {
      source: "feedback",
      batch_id: "ing_repeat",
      items: items(1, () => "repeat query"),
    };

    expect(
      (await post("/v1/ingest/badcases", body, bearer(token))).status,
    ).toBe(200);

    const replay = await post("/v1/ingest/badcases", body, bearer(token));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ duplicate: true });

    const mismatch = await post(
      "/v1/ingest/badcases",
      {
        ...body,
        items: [{ query: "repeat query", affected_pv: 999 }],
      },
      bearer(token),
    );
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: "payload_mismatch" });

    const [row] = await db.select().from(cases);
    expect(row?.affectedPv).toBe(10);
  });

  it("stores the x-searchlab-trace-id in case evidence", async () => {
    const { token } = await seedToken(["cases:ingest"]);
    const response = await post(
      "/v1/ingest/badcases",
      { source: "online_signal", items: items(1, () => "trace query") },
      { ...bearer(token), "x-searchlab-trace-id": "trace-abc" },
    );
    expect(response.status).toBe(200);

    const [row] = await db.select().from(cases);
    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, row!.id));
    expect(events.some((event) => (event.payload ?? "").includes("trace-abc"))).toBe(
      true,
    );
  });

  it("falls back to metadata.trace_id when the header is absent", async () => {
    const { token } = await seedToken(["cases:ingest"]);
    const response = await post(
      "/v1/ingest/badcases",
      {
        source: "online_signal",
        items: [
          { query: "metadata trace", metadata: { trace_id: "trace-body" } },
        ],
      },
      bearer(token),
    );
    expect(response.status).toBe(200);

    const [row] = await db.select().from(cases);
    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, row!.id));
    expect(
      events.some((event) => (event.payload ?? "").includes("trace-body")),
    ).toBe(true);
  });
});
