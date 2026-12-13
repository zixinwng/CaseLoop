/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@caseloop/core/actions";
import { encryptCredential, loadCredentialKey } from "@caseloop/core/crypto/credentials";
import { computeQueryHash } from "@caseloop/core/domain/query-hash";
import { processIngestMessage } from "@caseloop/core/ingest/consumer";
import { syncQueryJudgeRound } from "@caseloop/core/qj/sync";
import { createDb } from "../src/adapters/cloudflare/db";
import { actionServices } from "../src/adapters/cloudflare/services";
import {
  auditLogs,
  caseEvents,
  cases,
  problemClusters,
  sisterLinks,
  snapshots,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const HEX_KEY = "0123456789abcdef".repeat(4);
const tenantId = "tenant-qj";
const roundId = "rnd_01";

function actor(): Actor {
  return {
    type: "system",
    userId: null,
    tenantId,
    role: "member",
    authMethod: "system",
    scopes: ["*"],
  };
}

function deps(fetchFn: typeof fetch) {
  return {
    db,
    services: actionServices({ ...testEnv, CREDENTIAL_KEY: HEX_KEY }),
    fetchFn,
  };
}

const queries = [
  {
    query_id: "q_01",
    query: "苹果16",
    query_hash: "qj-wrong-hash",
    avg_score: 0.5,
    zero_result: false,
    error_tags: ["no_relevant_top_k"],
    symptom_tags: ["category_mismatch", "brand_model_mismatch"],
    reasons: ["首位返回手机壳配件", "型号不是16"],
    daily_pv: 120,
    category: "3C数码",
    top_k_items: [
      {
        rank: 1,
        item_id: "sku_991",
        title: "适用苹果16防摔手机壳",
        category: "配件",
      },
    ],
  },
  {
    query_id: "q_02",
    query: "iphone16pro",
    query_hash: "e8691a224ac772ab3e7359c254b36c7a656f46ddde0396f4d4efba22940af238",
    avg_score: 0.4,
    zero_result: true,
    error_tags: ["zero_result"],
    symptom_tags: ["zero_result"],
    reasons: ["未召回任何商品"],
    daily_pv: 34,
    category: "3C数码",
    top_k_items: [],
  },
];

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function seedQjLink(): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: HEX_KEY });
  if (key === null) throw new Error("test key missing");
  await db.insert(sisterLinks).values({
    id: crypto.randomUUID(),
    tenantId,
    type: "queryjudge",
    name: "QueryJudge",
    endpoint: "https://qj.example.com",
    tokenEncrypted: await encryptCredential(key, "qj-token"),
    configJson: JSON.stringify({
      project_id: "proj_01",
      default_max_score: 1.5,
    }),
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
  await db.delete(caseEvents);
  await db.delete(snapshots);
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(sisterLinks);
  await db.delete(webhookDeliveries);
});

describe("QueryJudge low-score sync", () => {
  it("pages through all results, maps fields and recomputes query_hash", async () => {
    await seedQjLink();
    const calls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("cursor=c2")) {
        return jsonResponse({ queries: [queries[1]], next_cursor: null });
      }
      return jsonResponse({ queries: [queries[0]], next_cursor: "c2" });
    }) as typeof fetch;

    const result = await syncQueryJudgeRound(deps(fetchFn), actor(), {
      round_id: roundId,
    });
    expect(result).toMatchObject({ round_id: roundId, ingested: 2 });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("max_score=1.5");
    expect(calls[1]).toContain("cursor=c2");

    const rows = await db.select().from(cases);
    const first = rows.find((row) => row.query === "苹果16");
    expect(first).toMatchObject({
      source: "queryjudge",
      affectedPv: 120,
      sourceRoundId: roundId,
      signalType: "low_relevance",
    });
    expect(first?.queryHash).toBe(await computeQueryHash("苹果16"));
    expect(first?.queryHash).not.toBe("qj-wrong-hash");
    expect(JSON.parse(first?.symptomTagsJson ?? "[]")).toEqual([
      "category_mismatch",
      "brand_model_mismatch",
    ]);
    expect(JSON.parse(first?.reasonsJson ?? "[]")).toEqual([
      "首位返回手机壳配件",
      "型号不是16",
    ]);

    const zero = rows.find((row) => row.query === "iphone16pro");
    expect(zero?.signalType).toBe("zero_result");

    const snapshotRows = await db
      .select()
      .from(snapshots)
      .where(eq(snapshots.caseId, first!.id));
    expect(snapshotRows).toHaveLength(1);
    expect(snapshotRows[0]).toMatchObject({
      connectorId: "queryjudge:proj_01",
      trigger: "ingest",
    });

    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, first!.id));
    expect(
      events.some((event) => (event.payload ?? "").includes('"avg_score":0.5')),
    ).toBe(true);
  });

  it("uses an explicit max_score and is idempotent per round", async () => {
    await seedQjLink();
    const calls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({ queries: [queries[0]], next_cursor: null });
    }) as typeof fetch;

    await syncQueryJudgeRound(deps(fetchFn), actor(), {
      round_id: roundId,
      max_score: 1.2,
    });
    expect(calls[0]).toContain("max_score=1.2");

    const second = await syncQueryJudgeRound(deps(fetchFn), actor(), {
      round_id: roundId,
      max_score: 1.2,
    });
    expect(second).toMatchObject({ ingested: 0, deduplicated: 1 });

    const [row] = await db.select().from(cases);
    expect(row?.affectedPv).toBe(120);
    expect(row?.occurrenceCount).toBe(1);
  });

  it("returns 409 integration_not_configured without a QJ link", async () => {
    const fetchFn = (async () =>
      jsonResponse({ queries: [] })) as typeof fetch;
    await expect(
      syncQueryJudgeRound(deps(fetchFn), actor(), { round_id: roundId }),
    ).rejects.toMatchObject({
      status: 409,
      code: "integration_not_configured",
    });
  });

  it("maps an unavailable QueryJudge to 503 without duplicate partial data", async () => {
    await seedQjLink();
    let call = 0;
    const failing = (async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse({ queries: [queries[0]], next_cursor: "c2" });
      }
      return jsonResponse({ error: "upstream_unavailable" }, 503);
    }) as typeof fetch;

    await expect(
      syncQueryJudgeRound(deps(failing), actor(), { round_id: roundId }),
    ).rejects.toMatchObject({ status: 503, code: "ingest_unavailable" });
    expect(await db.select().from(cases)).toHaveLength(1);

    // A retry skips the already-stored item and ingests the remaining page.
    const retrying = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("cursor=c2")) {
        return jsonResponse({ queries: [queries[1]], next_cursor: null });
      }
      return jsonResponse({ queries: [queries[0]], next_cursor: "c2" });
    }) as typeof fetch;
    const result = await syncQueryJudgeRound(deps(retrying), actor(), {
      round_id: roundId,
    });
    expect(result).toMatchObject({ ingested: 1, deduplicated: 1 });
    expect(await db.select().from(cases)).toHaveLength(2);

    const [first] = await db
      .select()
      .from(cases)
      .where(and(eq(cases.query, "苹果16")));
    expect(first?.affectedPv).toBe(120);
  });

  it("consumes a CASE_INGEST message by pulling the round", async () => {
    await seedQjLink();
    const fetchFn = (async () =>
      jsonResponse({ queries: [queries[0]], next_cursor: null })) as typeof fetch;

    await processIngestMessage(deps(fetchFn), {
      tenantId,
      roundId,
      maxScore: 1.2,
      projectId: "proj_01",
    });

    expect(await db.select().from(cases)).toHaveLength(1);
  });
});
