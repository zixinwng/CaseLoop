/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { describe, expect, it } from "vitest";
import {
  filterEvidenceRefs,
  parseClusterAttribution,
  proposeClusterAttribution,
  type ClusterAttributionInput,
} from "@caseloop/core/cluster/attribution";
import type { LlmProviderConfig } from "@caseloop/core/domain/llm";

const provider: LlmProviderConfig = {
  type: "openai_compat",
  baseUrl: "https://llm.example.com",
  model: "cluster-model",
  apiKey: null,
};

const input: ClusterAttributionInput = {
  cluster: {
    title: "品牌缩写未映射",
    signalBucket: "low_relevance",
    caseCount: 3,
    affectedPv: 300,
  },
  cases: [
    {
      caseId: "cas_01",
      query: "iphone16pro",
      symptomTags: ["category_mismatch"],
      reasons: ["首位返回手机壳配件"],
      affectedPv: 120,
      snapshotItems: [{ rank: 1, title: "适用苹果16防摔手机壳", category: "配件" }],
    },
  ],
};

function jsonResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function body(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    title: "品牌英文缩写未做同义词映射",
    root_cause_category: "synonym",
    root_cause_summary: "主词未扩展至苹果16 Pro，导致配件排前",
    confidence: 86,
    evidence_refs: ["case:cas_01"],
    recommendation: "补充品牌英文缩写到中文型号的同义词映射",
    suggested_merge_cluster_ids: ["clu_02"],
    ...overrides,
  });
}

describe("L3 cluster attribution", () => {
  it("parses a valid payload", () => {
    const parsed = parseClusterAttribution(JSON.parse(body()));
    expect(parsed).toMatchObject({
      root_cause_category: "synonym",
      confidence: 86,
      suggested_merge_cluster_ids: ["clu_02"],
    });
  });

  it("rejects a category outside the seven-value enum", () => {
    expect(() =>
      parseClusterAttribution(
        JSON.parse(body({ root_cause_category: "infra" })),
      ),
    ).toThrowError(
      expect.objectContaining({ code: "llm_bad_response" }),
    );
  });

  it("rejects confidence outside 0..100 or non-integers", () => {
    for (const confidence of [-1, 101, 50.5]) {
      expect(() =>
        parseClusterAttribution(JSON.parse(body({ confidence }))),
      ).toThrowError(
        expect.objectContaining({ code: "llm_bad_response" }),
      );
    }
  });

  it("keeps only evidence refs that resolve to real case/snapshot ids", () => {
    expect(
      filterEvidenceRefs(
        ["case:cas_01", "snapshot:snap_01", "case:missing", "bogus"],
        { caseIds: ["cas_01"], snapshotIds: ["snap_01"] },
      ),
    ).toEqual(["case:cas_01", "snapshot:snap_01"]);
  });

  it("calls the attribution provider and returns suggestions without merging", async () => {
    const calls: string[] = [];
    const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(init?.body));
      return jsonResponse(body());
    }) as typeof fetch;

    const parsed = await proposeClusterAttribution(
      { fetchFn },
      provider,
      input,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("iphone16pro");
    expect(parsed.suggested_merge_cluster_ids).toEqual(["clu_02"]);
    // Advisory only: the parser produces ids, it never mutates clusters.
    expect(parsed.root_cause_category).toBe("synonym");
  });

  it("maps a provider timeout to llm_call_failed", async () => {
    const fetchFn = (async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    }) as typeof fetch;
    await expect(
      proposeClusterAttribution({ fetchFn }, provider, input),
    ).rejects.toMatchObject({ code: "llm_call_failed" });
  });
});
