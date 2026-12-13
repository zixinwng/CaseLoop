/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {
  env,
  applyD1Migrations,
  type D1Migration,
} from "cloudflare:test";
import { beforeAll, describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createDb } from "../src/adapters/cloudflare/db";
import {
  problemClusters,
  sisterLinks,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;

beforeAll(async () => {
  await applyD1Migrations(
    testEnv.DB,
    testEnv.TEST_MIGRATIONS as unknown as D1Migration[],
  );
});

describe("governance schema (v2)", () => {
  it("problem_clusters roundtrips aggregation and nullable attribution fields", async () => {
    const db = createDb(testEnv);
    const id = crypto.randomUUID();
    const tenantId = crypto.randomUUID();

    await db.insert(problemClusters).values({
      id,
      tenantId,
      clusterKey: `ck_${id}`,
      title: "品牌缩写未做同义词映射",
      signalBucket: "low_relevance",
      affectedPv: 1820,
      caseCount: 14,
    });

    const [row] = await db
      .select()
      .from(problemClusters)
      .where(eq(problemClusters.id, id));
    expect(row).toMatchObject({
      id,
      tenantId,
      status: "open",
      signalBucket: "low_relevance",
      rootCauseCategory: null,
      rootCauseSummary: null,
      confidence: null,
      affectedPv: 1820,
      caseCount: 14,
      centroidEmbeddingJson: null,
      assigneeId: null,
      linkedRulesetVersion: null,
      linkedExperimentId: null,
    });

    await db
      .update(problemClusters)
      .set({
        status: "attributed",
        rootCauseCategory: "synonym",
        rootCauseSummary: "英文缩写未扩展为中文型号",
        confidence: 86,
        linkedRulesetVersion: "rp-main-v13",
        linkedExperimentId: "exp_101",
      })
      .where(eq(problemClusters.id, id));

    const [updated] = await db
      .select()
      .from(problemClusters)
      .where(eq(problemClusters.id, id));
    expect(updated.status).toBe("attributed");
    expect(updated.rootCauseCategory).toBe("synonym");
    expect(updated.confidence).toBe(86);
  });

  it("webhook_deliveries enforces the composite idempotency key", async () => {
    const db = createDb(testEnv);
    const tenantId = crypto.randomUUID();
    const row = {
      tenantId,
      provider: "rulepilot" as const,
      deliveryId: "delivery-1",
      eventType: "ruleset.published",
      processedAt: new Date(),
      payloadHash: "a".repeat(64),
    };
    await db.insert(webhookDeliveries).values(row);
    await expect(
      db.insert(webhookDeliveries).values(row),
    ).rejects.toThrow();
  });

  it("sister_links stores masked credentials and config JSON", async () => {
    const db = createDb(testEnv);
    const id = crypto.randomUUID();
    const tenantId = crypto.randomUUID();

    await db.insert(sisterLinks).values({
      id,
      tenantId,
      type: "queryjudge",
      name: "QueryJudge",
      endpoint: "https://qj.example.com",
      tokenEncrypted: "enc:v1:iv:ct",
      configJson: JSON.stringify({
        project_id: "proj_01",
        default_max_score: 1.5,
      }),
    });

    const [row] = await db
      .select()
      .from(sisterLinks)
      .where(eq(sisterLinks.id, id));
    expect(row).toMatchObject({
      id,
      tenantId,
      type: "queryjudge",
      name: "QueryJudge",
      enabled: true,
    });
    expect(JSON.parse(row.configJson ?? "{}")).toEqual({
      project_id: "proj_01",
      default_max_score: 1.5,
    });
  });
});
