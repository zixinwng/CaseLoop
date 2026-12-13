import { describe, expect, it } from "vitest";
import { createDemoPasswordHasher } from "../src/auth/password-hasher";
import { seedDemoData } from "../src/demo/seed";
import {
  auditLogs,
  cases,
  problemClusters,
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
    };
    expect(first.cases).toBe(12);
    expect(first.clusters).toBe(2);
    expect(first.snapshots).toBeGreaterThanOrEqual(20);
    expect(first.audit).toBe(8);

    await seedDemoData(db, deps);
    const second = {
      cases: (await db.select().from(cases)).length,
      clusters: (await db.select().from(problemClusters)).length,
      snapshots: (await db.select().from(snapshots)).length,
      audit: (await db.select().from(auditLogs)).length,
    };
    expect(second).toEqual(first);

    const rows = await db.select().from(cases);
    for (const row of rows) {
      expect(row.queryHash).toMatch(/^[0-9a-f]{64}$/);
      expect(["online_signal", "manual", "feedback"]).toContain(row.source);
    }
  });
});
