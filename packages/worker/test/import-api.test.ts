/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "@caseloop/core/runtime/app";
import {
  API_TOKEN_PREFIX,
  generateToken,
  hashApiToken,
} from "@caseloop/core/auth/token";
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
  tenants,
  users,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const app = createApp((bindings) => buildServices(bindings as unknown as Env));

async function seedToken(): Promise<string> {
  const tenantId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const token = `${API_TOKEN_PREFIX}${generateToken()}`;

  await db.insert(tenants).values({ id: tenantId, name: "Import team" });
  await db.insert(users).values({
    id: userId,
    email: `${userId}@example.com`,
    name: "Import user",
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
    scopes: JSON.stringify(["cases:ingest"]),
    prefix: token.slice(0, 10),
    tokenHash: await hashApiToken(token),
  });
  return token;
}

function post(
  path: string,
  body: unknown,
  token: string,
): Promise<Response> {
  return Promise.resolve(
    app.request(
      `https://example.com${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      },
      testEnv as unknown as Record<string, unknown>,
    ),
  );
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
  await db.delete(apiTokens);
  await db.delete(memberships);
  await db.delete(users);
  await db.delete(tenants);
  await db.delete(setupState);
});

describe("POST /v1/cases/import", () => {
  it("returns a dry-run preview without writing", async () => {
    const token = await seedToken();
    const response = await post(
      "/v1/cases/import",
      {
        format: "csv",
        content: "query,affected_pv\npreview one,5\npreview two,6\n",
        dry_run: true,
      },
      token,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      dry_run: boolean;
      valid: number;
      preview: unknown[];
    };
    expect(body).toMatchObject({ dry_run: true, valid: 2 });
    expect(body.preview).toHaveLength(2);
    expect(await db.select().from(cases)).toHaveLength(0);
  });

  it("commits CSV rows once and returns counts", async () => {
    const token = await seedToken();
    const response = await post(
      "/v1/cases/import",
      {
        format: "csv",
        content: "query,severity\nalpha one,high\nbeta two,low\n",
        dry_run: false,
      },
      token,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      created: 2,
      deduplicated: 0,
      invalid: 0,
    });
    expect(await db.select().from(cases)).toHaveLength(2);
  });

  it("returns 422 with line numbers unless skip_invalid is set", async () => {
    const token = await seedToken();
    const invalid = await post(
      "/v1/cases/import",
      { format: "csv", content: "query,severity\nvalid,high\n,high\n" },
      token,
    );
    expect(invalid.status).toBe(422);
    const body = (await invalid.json()) as { issues: { line: number }[] };
    expect(body.issues[0]?.line).toBe(3);

    const skipped = await post(
      "/v1/cases/import",
      {
        format: "csv",
        content: "query,severity\nvalid,high\n,high\n",
        skip_invalid: true,
      },
      token,
    );
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toMatchObject({ created: 1, invalid: 1 });
  });

  it("imports JSONL", async () => {
    const token = await seedToken();
    const content = [
      JSON.stringify({ query: "jsonl alpha", affected_pv: 3 }),
      JSON.stringify({ query: "jsonl beta" }),
    ].join("\n");
    const response = await post(
      "/v1/cases/import",
      { format: "jsonl", content },
      token,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ created: 2 });
  });

  it("rejects oversized content with 413", async () => {
    const token = await seedToken();
    const response = await post(
      "/v1/cases/import",
      {
        format: "csv",
        content: `query\n${"a".repeat(5 * 1024 * 1024)}`,
      },
      token,
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "batch_too_large" });
  });

  it("denies tokens without the cases:ingest alias", async () => {
    const token = await seedToken();
    const tenantId = (await db.select().from(tenants))[0]!.id;
    await db.insert(apiTokens).values({
      id: crypto.randomUUID(),
      tenantId,
      userId: (await db.select().from(users))[0]!.id,
      name: "case list only",
      scopes: JSON.stringify(["case.list"]),
      prefix: "cl_limited",
      tokenHash: await hashApiToken("cl_limited_token"),
    });

    const response = await post(
      "/v1/cases/import",
      { format: "csv", content: "query\ndenied\n" },
      "cl_limited_token",
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "token_scope_denied" });
  });
});
