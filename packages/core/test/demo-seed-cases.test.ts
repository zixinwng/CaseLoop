import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDemoPasswordHasher } from "../src/auth/password-hasher";
import { seedDemoBase } from "../src/demo/seed-base";
import { seedDemoCases } from "../src/demo/seed-cases";
import {
  attributions,
  caseEvents,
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

const STATUSES = [
  "new",
  "triaged",
  "attributed",
  "fixing",
  "verified",
  "closed",
  "reopened",
];
const SOURCES = ["manual", "feedback", "online_signal"];
const SEVERITIES = ["low", "medium", "high", "critical"];

describe("seedDemoCases", () => {
  it("seeds 12 cases with consistent timeline and attribution refs", async () => {
    const { db } = createTestDatabase();
    await seedDemoBase(db, deps);
    await seedDemoCases(db, deps);
    await seedDemoCases(db, deps);

    const rows = await db.select().from(cases);
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(STATUSES));
    expect(new Set(rows.map((r) => r.source))).toEqual(new Set(SOURCES));
    expect(new Set(rows.map((r) => r.severity))).toEqual(new Set(SEVERITIES));
    expect(rows.filter((r) => r.variantId !== null)).toHaveLength(2);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.queryHash))).toBe(true);

    const events = await db.select().from(caseEvents);
    for (const row of rows) {
      expect(events.filter((e) => e.caseId === row.id).length).toBeGreaterThanOrEqual(3);
    }

    const attrs = await db.select().from(attributions);
    expect(attrs.filter((a) => a.status === "confirmed")).toHaveLength(8);
    expect(attrs.filter((a) => a.status === "proposed")).toHaveLength(2);
    expect(attrs.filter((a) => a.status === "rejected")).toHaveLength(1);

    for (const row of rows) {
      if (row.currentAttributionId === null) continue;
      const [attr] = await db.select().from(attributions).where(eq(attributions.id, row.currentAttributionId));
      expect(attr.caseId).toBe(row.id);
      expect(attr.status).toBe("confirmed");
    }

    expect((await db.select().from(snapshots)).length).toBeGreaterThanOrEqual(20);
    expect(await db.select().from(problemClusters)).toHaveLength(4);
  });

  it("keeps the timeline chronological and links cluster members", async () => {
    const { db } = createTestDatabase();
    await seedDemoBase(db, deps);
    await seedDemoCases(db, deps);

    const allCases = await db.select().from(cases);
    const allEvents = await db.select().from(caseEvents);
    const clusters = await db.select().from(problemClusters);
    const members = allCases.filter((row) => row.clusterId !== null);
    expect(members).toHaveLength(8);

    for (const row of allCases) {
      const latest = Math.max(
        ...allEvents
          .filter((event) => event.caseId === row.id)
          .map((event) => event.createdAt.getTime()),
        row.createdAt.getTime(),
      );
      expect(row.updatedAt.getTime()).toBeGreaterThanOrEqual(latest);
    }

    for (const cluster of clusters) {
      const clusterCases = allCases.filter((row) => row.clusterId === cluster.id);
      expect(clusterCases.length).toBeGreaterThanOrEqual(2);
      for (const row of clusterCases) {
        expect(cluster.caseCount).toBeGreaterThanOrEqual(1);
      }
    }
  });
});
