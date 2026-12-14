import { describe, expect, it } from "vitest";
import {
  buildMergeConfirmation,
  canMerge,
  isReadOnly,
  linkageBadges,
  mergeTarget,
  recommendationSummary,
  visibleSuggestionChips,
  sortClustersByAffectedPv,
  toggleClusterSelection,
  type ClusterLike,
} from "./clusters";

function cluster(
  id: string,
  affectedPv: number,
  overrides: Partial<ClusterLike> = {},
): ClusterLike {
  return {
    cluster_id: id,
    title: `cluster ${id}`,
    status: "open",
    signal_bucket: "low_relevance",
    root_cause_category: null,
    affected_pv: affectedPv,
    case_count: 1,
    assignee_id: null,
    linked_ruleset_version: null,
    linked_experiment_id: null,
    ...overrides,
  };
}

describe("sortClustersByAffectedPv", () => {
  it("orders by affected PV descending and breaks ties by cluster id", () => {
    const sorted = sortClustersByAffectedPv([
      cluster("clu_b", 100),
      cluster("clu_c", 320),
      cluster("clu_a", 100),
    ]);

    expect(sorted.map((row) => row.cluster_id)).toEqual([
      "clu_c",
      "clu_a",
      "clu_b",
    ]);
  });

  it("does not mutate the input array", () => {
    const input = [cluster("clu_a", 1), cluster("clu_b", 2)];
    sortClustersByAffectedPv(input);
    expect(input.map((row) => row.cluster_id)).toEqual(["clu_a", "clu_b"]);
  });
});

describe("selection and merge", () => {
  it("toggles cluster selection without duplicates", () => {
    expect(toggleClusterSelection([], "clu_a")).toEqual(["clu_a"]);
    expect(toggleClusterSelection(["clu_a"], "clu_a")).toEqual([]);
    expect(toggleClusterSelection(["clu_a"], "clu_b")).toEqual([
      "clu_a",
      "clu_b",
    ]);
  });

  it("requires at least two clusters for a merge", () => {
    expect(canMerge([])).toBe(false);
    expect(canMerge(["clu_a"])).toBe(false);
    expect(canMerge(["clu_a", "clu_b"])).toBe(true);
  });

  it("picks the highest affected PV as the default merge target", () => {
    expect(
      mergeTarget([cluster("clu_a", 10), cluster("clu_b", 30)])?.cluster_id,
    ).toBe("clu_b");
    expect(
      mergeTarget([cluster("clu_b", 30), cluster("clu_a", 30)])?.cluster_id,
    ).toBe("clu_a");
    expect(mergeTarget([])).toBeNull();
  });

  it("builds a confirmation naming the target and source clusters", () => {
    const confirmation = buildMergeConfirmation(
      [cluster("clu_a", 10), cluster("clu_b", 30), cluster("clu_c", 20)],
      ["clu_a", "clu_b"],
    );

    expect(confirmation.targetId).toBe("clu_b");
    expect(confirmation.sourceIds).toEqual(["clu_a"]);
    expect(confirmation.missingIds).toEqual([]);
  });

  it("reports selected ids that are no longer in the list", () => {
    const confirmation = buildMergeConfirmation(
      [cluster("clu_a", 10)],
      ["clu_a", "clu_missing"],
    );

    expect(confirmation.targetId).toBe("clu_a");
    expect(confirmation.missingIds).toEqual(["clu_missing"]);
  });
});

describe("cluster helpers", () => {
  it("treats viewers as read-only", () => {
    expect(isReadOnly("viewer")).toBe(true);
    expect(isReadOnly("member")).toBe(false);
    expect(isReadOnly("tenant_admin")).toBe(false);
    expect(isReadOnly(null)).toBe(false);
  });

  it("exposes linkage badges only for bound clusters", () => {
    expect(linkageBadges(cluster("clu_a", 1))).toEqual([]);
    expect(
      linkageBadges(
        cluster("clu_b", 1, {
          linked_ruleset_version: "rp-main-v12",
          linked_experiment_id: "exp_101",
        }),
      ),
    ).toEqual([
      { kind: "ruleset", value: "rp-main-v12" },
      { kind: "experiment", value: "exp_101" },
    ]);
  });
});

describe("AI suggestion helpers", () => {
  it("renders at most two suggestion chips and an overflow count", () => {
    const row = cluster("clu_a", 10, {
      suggested_merge_clusters: [
        { cluster_id: "clu_b", title: "B", status: "open", affected_pv: 1, case_count: 1 },
        { cluster_id: "clu_c", title: "C", status: "open", affected_pv: 1, case_count: 1 },
        { cluster_id: "clu_d", title: "D", status: "open", affected_pv: 1, case_count: 1 },
      ],
    });
    const chips = visibleSuggestionChips(row);
    expect(chips.visible.map((chip) => chip.cluster_id)).toEqual([
      "clu_b",
      "clu_c",
    ]);
    expect(chips.overflow).toBe(1);
  });

  it("truncates long recommendations and keeps empty text empty", () => {
    expect(recommendationSummary(cluster("clu_a", 1))).toBe("");
    expect(
      recommendationSummary(
        cluster("clu_a", 1, { recommendation: "x".repeat(100) }),
        10,
      ),
    ).toBe("xxxxxxxxx…");
  });
});
