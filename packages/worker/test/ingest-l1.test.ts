/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@caseloop/core/actions";
import { createDb } from "../src/adapters/cloudflare/db";
import { actionServices } from "../src/adapters/cloudflare/services";
import {
  auditLogs,
  caseEvents,
  cases,
  problemClusters,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import { computeQueryHash } from "@caseloop/core/domain/query-hash";
import {
  ingestBadcases,
  type IngestItemInput,
} from "@caseloop/core/ingest/core";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const tenantId = "tenant-l1";

function makeActor(tenant = tenantId): Actor {
  return {
    type: "system",
    userId: null,
    tenantId: tenant,
    role: "member",
    authMethod: "system",
    scopes: ["*"],
  };
}

function deps() {
  return { db, services: actionServices(testEnv) };
}

async function ingest(
  tenant: string,
  batchId: string | undefined,
  items: IngestItemInput[],
): Promise<Awaited<ReturnType<typeof ingestBadcases>>> {
  return ingestBadcases(deps(), makeActor(tenant), {
    source: "online_signal",
    batch_id: batchId,
    items,
  });
}

async function caseByQuery(query: string) {
  const [row] = await db
    .select()
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        eq(cases.queryHash, await computeQueryHash(query)),
      ),
    );
  return row;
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
});

describe("L1 deterministic ingest", () => {
  it("merges observations with the same query hash and counts PV once per batch", async () => {
    const first = await ingest(tenantId, "batch-1", [
      { query: "  iPhone 16  Pro  ", affected_pv: 100, severity: "low" },
    ]);
    expect(first).toMatchObject({ ingested: 1, deduplicated: 0 });
    const created = await caseByQuery("  iPhone 16  Pro  ");
    expect(created).toMatchObject({
      affectedPv: 100,
      occurrenceCount: 1,
      severity: "low",
      status: "new",
      source: "online_signal",
    });

    // Same hash, different raw spelling and a different batch.
    const second = await ingest(tenantId, "batch-2", [
      { query: "iphone　16　pro", affected_pv: 40, severity: "high" },
    ]);
    expect(second).toMatchObject({ ingested: 0, deduplicated: 1 });

    const merged = await caseByQuery("iphone 16 pro");
    expect(merged?.id).toBe(created?.id);
    expect(merged).toMatchObject({
      affectedPv: 140,
      occurrenceCount: 2,
      severity: "high",
    });
    // The first stored raw query is preserved.
    expect(merged?.query).toBe("  iPhone 16  Pro  ");
  });

  it("reopens the most recent closed case on recurrence", async () => {
    const first = await ingest(tenantId, "batch-closed-1", [
      { query: "closed query", affected_pv: 10, severity: "low" },
    ]);
    expect(first.ingested).toBe(1);
    const [row] = await db.select().from(cases);
    await db
      .update(cases)
      .set({ status: "closed", updatedAt: new Date() })
      .where(eq(cases.id, row!.id));

    const second = await ingest(tenantId, "batch-closed-2", [
      { query: "closed query", affected_pv: 5, severity: "high" },
    ]);
    expect(second).toMatchObject({
      ingested: 0,
      deduplicated: 1,
      reopened: 1,
    });
    const rows = await db.select().from(cases);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: row!.id,
      status: "reopened",
      recurrenceCount: 1,
      affectedPv: 15,
      occurrenceCount: 2,
      severity: "high",
    });

    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, row!.id));
    expect(
      events.some(
        (event) =>
          event.kind === "transition" &&
          event.fromStatus === "closed" &&
          event.toStatus === "reopened",
      ),
    ).toBe(true);
    expect(
      events.some(
        (event) =>
          event.kind === "evidence" &&
          (event.payload ?? "").includes("ingest_reopen"),
      ),
    ).toBe(true);
    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "case.reopen"));
    expect(audit?.entityId).toBe(row!.id);
  });

  it("detaches a reopened case from its closed cluster and re-clusters it", async () => {
    const first = await ingest(tenantId, "batch-cluster-1", [
      { query: "cluster reopen", affected_pv: 10 },
    ]);
    const originalClusterId = first.cluster_ids[0]!;
    const row = await caseByQuery("cluster reopen");
    await db
      .update(problemClusters)
      .set({ status: "closed" })
      .where(eq(problemClusters.id, originalClusterId));
    await db
      .update(cases)
      .set({ status: "closed", updatedAt: new Date() })
      .where(eq(cases.id, row!.id));

    const second = await ingest(tenantId, "batch-cluster-2", [
      { query: "cluster reopen", affected_pv: 4 },
    ]);
    expect(second).toMatchObject({ reopened: 1, deduplicated: 1 });
    const reopened = await caseByQuery("cluster reopen");
    expect(reopened?.status).toBe("reopened");
    expect(reopened?.clusterId).not.toBe(originalClusterId);
    expect(second.cluster_ids).toContain(reopened?.clusterId);
    const [oldCluster] = await db
      .select()
      .from(problemClusters)
      .where(eq(problemClusters.id, originalClusterId));
    expect(oldCluster?.status).toBe("closed");
  });

  it("reopens exactly once under concurrent observations", async () => {
    await ingest(tenantId, "batch-race-0", [{ query: "race query" }]);
    const [row] = await db.select().from(cases);
    await db
      .update(cases)
      .set({ status: "closed", updatedAt: new Date() })
      .where(eq(cases.id, row!.id));

    const results = await Promise.all([
      ingest(tenantId, "batch-race-1", [{ query: "race query", affected_pv: 1 }]),
      ingest(tenantId, "batch-race-2", [{ query: "race query", affected_pv: 2 }]),
    ]);
    const reopened = results.reduce(
      (total, result) => total + (result.reopened ?? 0),
      0,
    );
    expect(reopened).toBe(1);
    const rows = await db.select().from(cases);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("reopened");
    const transitions = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, row!.id));
    expect(
      transitions.filter(
        (event) =>
          event.kind === "transition" && event.toStatus === "reopened",
      ),
    ).toHaveLength(1);
  });

  it("adds the maximum affected_pv once for duplicate hashes in one batch", async () => {
    const result = await ingest(tenantId, "batch-dupe", [
      { query: "same batch", affected_pv: 100 },
      { query: "SAME   BATCH", affected_pv: 300 },
      { query: " same batch ", affected_pv: 50 },
    ]);
    expect(result).toMatchObject({ ingested: 1, deduplicated: 0 });
    const row = await caseByQuery("same batch");
    expect(row).toMatchObject({ affectedPv: 300, occurrenceCount: 1 });
  });

  it("unions symptom tags and reasons without duplicates", async () => {
    await ingest(tenantId, "batch-tags-1", [
      {
        query: "tag query",
        symptom_tags: ["category_mismatch", "brand_model_mismatch"],
        reasons: ["配件排前"],
      },
    ]);
    await ingest(tenantId, "batch-tags-2", [
      {
        query: "tag query",
        symptom_tags: ["brand_model_mismatch", "price_mismatch"],
        reasons: ["配件排前", "价格不符"],
      },
    ]);

    const row = await caseByQuery("tag query");
    expect(JSON.parse(row!.symptomTagsJson ?? "[]")).toEqual([
      "category_mismatch",
      "brand_model_mismatch",
      "price_mismatch",
    ]);
    expect(JSON.parse(row!.reasonsJson ?? "[]")).toEqual([
      "配件排前",
      "价格不符",
    ]);
  });

  it("upgrades severity and fills empty context fields only once", async () => {
    await ingest(tenantId, "batch-fields-1", [
      { query: "field query", severity: "low" },
    ]);
    await ingest(tenantId, "batch-fields-2", [
      {
        query: "field query",
        severity: "critical",
        title: "补充标题",
        description: "补充描述",
        experiment_id: "exp_101",
        variant_key: "treatment_a",
        round_id: "rnd_01",
      },
    ]);
    await ingest(tenantId, "batch-fields-3", [
      {
        query: "field query",
        severity: "medium",
        title: "不应覆盖",
        experiment_id: "exp_999",
        round_id: "rnd_999",
      },
    ]);

    const row = await caseByQuery("field query");
    expect(row).toMatchObject({
      severity: "critical",
      title: "补充标题",
      description: "补充描述",
      experimentId: "exp_101",
      variantKey: "treatment_a",
      sourceRoundId: "rnd_01",
    });
  });

  it("collapses conflicting signal types to other and records evidence", async () => {
    await ingest(tenantId, "batch-signal-1", [
      { query: "signal query", signal_type: "zero_result" },
    ]);
    await ingest(tenantId, "batch-signal-2", [
      { query: "signal query", signal_type: "low_ctr" },
    ]);

    const row = await caseByQuery("signal query");
    expect(row?.signalType).toBe("other");
    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, row!.id));
    expect(
      events.some((event) => {
        const payload = JSON.parse(event.payload ?? "{}") as {
          type?: string;
          signalTypeConflict?: boolean;
        };
        return (
          payload.type === "ingest_merge" &&
          payload.signalTypeConflict === true
        );
      }),
    ).toBe(true);
  });

  it("is idempotent per batch item and rejects payload mismatches", async () => {
    const items: IngestItemInput[] = [
      { query: "idempotent query", affected_pv: 20 },
    ];
    const first = await ingest(tenantId, "batch-idem", items);
    expect(first).toMatchObject({ ingested: 1, deduplicated: 0 });

    const replay = await ingest(tenantId, "batch-idem", items);
    expect(replay).toMatchObject({
      ingested: 0,
      deduplicated: 1,
      duplicate: true,
    });
    expect((await caseByQuery("idempotent query"))?.affectedPv).toBe(20);

    await expect(
      ingest(tenantId, "batch-idem", [
        { query: "idempotent query", affected_pv: 999 },
      ]),
    ).rejects.toMatchObject({ status: 409, code: "payload_mismatch" });
    expect((await caseByQuery("idempotent query"))?.affectedPv).toBe(20);
  });

  it("keeps tenants isolated even for the same query hash", async () => {
    await ingest("tenant-l1-a", "batch-tenant-a", [
      { query: "shared query", affected_pv: 5 },
    ]);
    await ingest("tenant-l1-b", "batch-tenant-b", [
      { query: "shared query", affected_pv: 7 },
    ]);

    const rows = await db.select().from(cases);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.tenantId))).toEqual(
      new Set(["tenant-l1-a", "tenant-l1-b"]),
    );
  });
});
