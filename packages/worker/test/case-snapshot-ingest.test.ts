/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@caseloop/core/actions";
import { createDb } from "../src/adapters/cloudflare/db";
import { actionServices } from "../src/adapters/cloudflare/services";
import { runSnapshotRetention } from "@caseloop/core/cron/cleanup";
import {
  auditLogs,
  caseEvents,
  cases,
  problemClusters,
  searchConnectors,
  snapshots,
  webhookDeliveries,
} from "@caseloop/core/db/schema";
import { ingestBadcases } from "@caseloop/core/ingest/core";
import type { EnrichQueueMessage } from "@caseloop/core/queues";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const tenantId = "tenant-snapshot-ingest";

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

function services(extra: Record<string, unknown> = {}) {
  return { ...actionServices(testEnv), ...extra };
}

async function ingest(query: string, batch: string, withSnapshot: boolean) {
  return ingestBadcases(
    { db, services: services() },
    actor(),
    {
      source: "online_signal",
      batch_id: batch,
      items: [
        {
          query,
          affected_pv: 1,
          ...(withSnapshot
            ? {
                snapshot_items: [
                  {
                    rank: 1,
                    item_id: "sku_1",
                    title: "外部快照商品",
                    category: "配件",
                  },
                ],
              }
            : {}),
        },
      ],
    },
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
  await db.delete(snapshots);
  await db.delete(cases);
  await db.delete(problemClusters);
  await db.delete(searchConnectors);
  await db.delete(webhookDeliveries);
});

describe("ingest snapshots", () => {
  it("stores external snapshot items under a pseudo connector with trigger=ingest", async () => {
    await ingest("external snapshot query", "snap-1", true);

    const [caseRow] = await db.select().from(cases);
    const [snapshot] = await db
      .select()
      .from(snapshots)
      .where(eq(snapshots.caseId, caseRow!.id));
    expect(snapshot).toMatchObject({
      tenantId,
      connectorId: "ingest:online_signal",
      trigger: "ingest",
      query: "external snapshot query",
    });
    expect(JSON.parse(snapshot!.items)).toEqual([
      {
        item_id: "sku_1",
        title: "外部快照商品",
        category: "配件",
        imageUrl: null,
        price: null,
        attrs: null,
        rank: 1,
      },
    ]);
    // The pseudo connector never becomes a real search_connectors row.
    expect(await db.select().from(searchConnectors)).toHaveLength(0);
  });

  it("records enrichment_skipped:no_connector without a connector", async () => {
    await ingest("no connector query", "snap-2", false);

    const [caseRow] = await db.select().from(cases);
    const events = await db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, caseRow!.id));
    expect(
      events.some((event) => {
        const payload = JSON.parse(event.payload ?? "{}") as {
          type?: string;
          reason?: string;
        };
        return (
          payload.type === "enrichment_skipped" &&
          payload.reason === "no_connector"
        );
      }),
    ).toBe(true);
  });

  it("enqueues enrichment when a connector exists and no snapshot was supplied", async () => {
    await db.insert(searchConnectors).values({
      id: crypto.randomUUID(),
      tenantId,
      name: "catalog",
      type: "generic",
      endpoint: "https://example.com/search",
      authConfig: "enc:v1:placeholder",
      requestTpl: "{}",
      responseMap: "{}",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const sent: EnrichQueueMessage[] = [];
    await ingestBadcases(
      {
        db,
        services: services({
          enrichQueue: {
            async send(body: EnrichQueueMessage) {
              sent.push(body);
            },
          },
        }),
      },
      actor(),
      {
        source: "online_signal",
        batch_id: "snap-3",
        items: [{ query: "connector query" }],
      },
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ tenantId });
  });

  it("retains only the newest 10 snapshots per case", async () => {
    for (let index = 0; index < 12; index += 1) {
      await ingest("retention query", `snap-ret-${index}`, true);
    }
    const [caseRow] = await db.select().from(cases);
    expect(
      await db
        .select()
        .from(snapshots)
        .where(eq(snapshots.caseId, caseRow!.id)),
    ).toHaveLength(12);

    const result = await runSnapshotRetention(db);
    expect(result.deleted).toBe(2);
    expect(
      await db
        .select()
        .from(snapshots)
        .where(eq(snapshots.caseId, caseRow!.id)),
    ).toHaveLength(10);
  });
});
