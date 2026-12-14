import { describe, expect, it } from "vitest";
import { createDemoPasswordHasher } from "../src/auth/password-hasher";
import { seedDemoData } from "../src/demo/seed";
import {
  auditLogs,
  cases,
  clusterHandoffs,
  problemClusters,
  sisterLinks,
  snapshots,
} from "../src/db/schema";
import { createTestDatabase } from "./support/sqlite";

const deps = {
  passwords: createDemoPasswordHasher(),
  credentialKey: "11".repeat(32),
  baseUrl: "https://demo.example.com",
};

describe("seedDemoData", () => {
  it("seeds the governance narrative and stays identical across two runs", async () => {
    const { db } = createTestDatabase();
    await seedDemoData(db, deps);
    const first = {
      cases: (await db.select().from(cases)).length,
      clusters: (await db.select().from(problemClusters)).length,
      snapshots: (await db.select().from(snapshots)).length,
      audit: (await db.select().from(auditLogs)).length,
      handoffs: (await db.select().from(clusterHandoffs)).length,
    };
    expect(first.cases).toBe(12);
    expect(first.clusters).toBe(4);
    expect(first.snapshots).toBeGreaterThanOrEqual(20);
    expect(first.audit).toBe(8);

    await seedDemoData(db, deps);
    const second = {
      cases: (await db.select().from(cases)).length,
      clusters: (await db.select().from(problemClusters)).length,
      snapshots: (await db.select().from(snapshots)).length,
      audit: (await db.select().from(auditLogs)).length,
      handoffs: (await db.select().from(clusterHandoffs)).length,
    };
    expect(second).toEqual(first);

    const rows = await db.select().from(cases);
    for (const row of rows) {
      expect(row.queryHash).toMatch(/^[0-9a-f]{64}$/);
      expect(["online_signal", "manual", "feedback"]).toContain(row.source);
    }

    const clusters = await db.select().from(problemClusters);
    const pending = clusters.find((row) => row.id === "demo-cluster-03");
    expect(pending).toMatchObject({
      status: "open",
      rootCauseCategory: "synonym",
      recommendation: "为英文缩写与中文型号建立双向同义词扩展。",
    });
    expect(JSON.parse(pending?.suggestedMergeClusterIdsJson ?? "[]")).toEqual([
      "demo-cluster-01",
    ]);
    const unattributed = clusters.find((row) => row.id === "demo-cluster-04");
    expect(unattributed).toMatchObject({
      status: "open",
      rootCauseCategory: null,
      recommendation: null,
    });

    const links = await db.select().from(sisterLinks);
    expect(links).toEqual([
      expect.objectContaining({
        type: "rulepilot",
        endpoint: "https://demo.example.com/api/demo/rulepilot",
        enabled: true,
      }),
    ]);
    expect(links[0]?.tokenEncrypted).toMatch(/^enc:v1:/);
  });
});
