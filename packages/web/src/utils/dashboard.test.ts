import { describe, expect, it } from "vitest";
import {
  attentionTiles,
  countRows,
  governanceTiles,
  pendingVerificationRows,
  type GovernanceSummary,
} from "./dashboard";

function summary(overrides: Partial<GovernanceSummary> = {}): GovernanceSummary {
  return {
    open_clusters: 12,
    total_affected_pv: 48_210,
    clusters_by_status: {
      open: 12,
      attributed: 5,
      fixing: 3,
      verified: 1,
      closed: 20,
    },
    root_cause_distribution: {
      tokenization: 1,
      synonym: 8,
      recall: 4,
      ranking: 2,
      data: 1,
      frontend: 1,
      other: 0,
    },
    source_distribution: {
      manual: 10,
      queryjudge: 30,
      online_signal: 6,
      feedback: 3,
      csv_import: 8,
    },
    pending_verification: 4,
    pending_attribution_clusters: 7,
    merge_suggestion_clusters: 2,
    handoff_sent_clusters: 3,
    ...overrides,
  };
}

describe("governanceTiles", () => {
  it("maps governance metrics to KPI tiles", () => {
    expect(governanceTiles(summary())).toEqual([
      {
        key: "openClusters",
        labelKey: "page.dashboard.tiles.openClusters",
        value: 12,
      },
      {
        key: "totalAffectedPv",
        labelKey: "page.dashboard.tiles.totalAffectedPv",
        value: 48_210,
      },
      {
        key: "pendingVerification",
        labelKey: "page.dashboard.tiles.pendingVerification",
        value: 4,
      },
    ]);
  });
});

describe("countRows", () => {
  it("keeps the declared order and drops zero counts", () => {
    expect(
      countRows(
        ["open", "attributed", "fixing", "verified", "closed"] as const,
        summary().clusters_by_status,
      ),
    ).toEqual([
      { key: "open", count: 12 },
      { key: "attributed", count: 5 },
      { key: "fixing", count: 3 },
      { key: "verified", count: 1 },
      { key: "closed", count: 20 },
    ]);

    expect(
      countRows(["other", "synonym"] as const, {
        other: 0,
        synonym: 8,
      }),
    ).toEqual([{ key: "synonym", count: 8 }]);
  });

  it("tolerates a partial counts record", () => {
    expect(
      countRows(["open", "closed"] as const, {} as Record<"open" | "closed", number>),
    ).toEqual([]);
  });
});

describe("pendingVerificationRows", () => {
  it("lists verified and fixing clusters that still need a conclusion", () => {
    expect(pendingVerificationRows(summary())).toEqual([
      { key: "fixing", count: 3 },
      { key: "verified", count: 1 },
    ]);
  });
});

describe("attentionTiles", () => {
  it("maps the three AI attention queues to cluster filters", () => {
    expect(attentionTiles(summary())).toEqual([
      {
        key: "pendingAttribution",
        labelKey: "page.dashboard.attention.pendingAttribution",
        attention: "pending_attribution",
        value: 7,
      },
      {
        key: "mergeSuggestion",
        labelKey: "page.dashboard.attention.mergeSuggestion",
        attention: "merge_suggestion",
        value: 2,
      },
      {
        key: "handoffSent",
        labelKey: "page.dashboard.attention.handoffSent",
        attention: "handoff_sent",
        value: 3,
      },
    ]);
  });
});
