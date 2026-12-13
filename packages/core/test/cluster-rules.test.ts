import { describe, expect, it } from "vitest";
import {
  charBigrams,
  hasSharedStem,
  isRuleMatch,
  jaccard,
  ruleSimilarity,
  selectRuleCandidate,
  signalBucketFor,
  tokenSet,
} from "../src/cluster/rules";

describe("L2 rule clustering primitives", () => {
  it("maps case signal types to cluster buckets", () => {
    expect(signalBucketFor("zero_result")).toBe("zero_result");
    expect(signalBucketFor("low_relevance")).toBe("low_relevance");
    expect(signalBucketFor("low_ctr")).toBe("low_ctr");
    expect(signalBucketFor("feedback")).toBe("feedback");
    expect(signalBucketFor("other")).toBe("mixed");
    expect(signalBucketFor(undefined)).toBe("mixed");
  });

  it("builds character bigrams after removing whitespace", () => {
    expect([...charBigrams("iphone 16")].sort()).toEqual(
      ["16", "e1", "ho", "ip", "ne", "on", "ph"].sort(),
    );
    expect([...charBigrams("a")]).toEqual([]);
  });

  it("tokenizes latin words and single CJK characters", () => {
    expect([...tokenSet("iPhone16 Pro 苹果")].sort()).toEqual(
      ["iphone16", "pro", "果", "苹"].sort(),
    );
  });

  it("computes Jaccard similarity with an empty-set guard", () => {
    expect(jaccard(new Set(["a", "b"]), new Set(["b", "c"]))).toBeCloseTo(
      1 / 3,
    );
    expect(jaccard(new Set(), new Set())).toBe(0);
    expect(jaccard(new Set(["a"]), new Set())).toBe(0);
  });

  it("merges at or above the 0.65 threshold", () => {
    // Char-bigram Jaccard 10/13 beats the 3/4 token Jaccard.
    expect(ruleSimilarity("iphone 16 pro", "iphone 16 pro max")).toBeCloseTo(
      10 / 13,
    );
    expect(isRuleMatch("iphone 16 pro", "iphone 16 pro max")).toBe(true);

    expect(ruleSimilarity("refund policy", "iphone 16")).toBeLessThan(0.65);
    expect(isRuleMatch("refund policy", "iphone 16")).toBe(false);
  });

  it("matches a shared latin or CJK stem even below the similarity floor", () => {
    expect(hasSharedStem("iphone16pro", "iphone 16")).toBe(true);
    expect(isRuleMatch("iphone16pro", "iphone charger")).toBe(true);
    expect(hasSharedStem("苹果手机壳", "苹果16")).toBe(true);
    expect(hasSharedStem("refund", "ranking")).toBe(false);
  });

  it("excludes closed clusters and caps candidates at 500", () => {
    const closed = [
      {
        id: "clu_closed",
        query: "same query",
        status: "closed",
        affectedPv: 100,
      },
    ];
    expect(selectRuleCandidate("same query", closed)).toBeNull();

    const many = Array.from({ length: 600 }, (_, index) => ({
      id: `clu_${index}`,
      query: index === 550 ? "same query" : `unrelated ${index}`,
      status: "open",
      affectedPv: 0,
    }));
    expect(selectRuleCandidate("same query", many)).toBeNull();
    expect(
      selectRuleCandidate("same query", many, { limit: 600 })?.id,
    ).toBe("clu_550");
  });

  it("picks the highest similarity, then affected_pv, then id", () => {
    const candidates = [
      { id: "clu_b", query: "iphone 16 pro", status: "open", affectedPv: 10 },
      { id: "clu_a", query: "iphone 16 pro max", status: "open", affectedPv: 10 },
      { id: "clu_c", query: "iphone 16 pro max", status: "open", affectedPv: 50 },
    ];
    // The exact-ish first candidate has the highest token similarity.
    expect(selectRuleCandidate("iphone 16 pro", candidates)?.id).toBe("clu_b");

    const tied = [
      { id: "clu_z", query: "iphone 16 pro max", status: "open", affectedPv: 10 },
      { id: "clu_y", query: "iphone 16 pro max", status: "open", affectedPv: 10 },
    ];
    expect(selectRuleCandidate("iphone 16 pro", tied)?.id).toBe("clu_y");
  });
});
