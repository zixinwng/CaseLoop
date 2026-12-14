import { describe, expect, it } from "vitest";
import { CLUSTER_ATTRIBUTION_SYSTEM_PROMPT, clusterAttributionSchema } from "../src/cluster/attribution";
import { demoSearch } from "../src/demo/fixtures";
import { demoLlmContent } from "../src/demo/llm-fixture";

describe("demoSearch", () => {
  it("returns deterministic results, caps size, and supports zero-result", () => {
    expect(demoSearch("无线蓝牙耳机", 5).data).toHaveLength(5);
    expect(demoSearch("无线蓝牙耳机", 99).data.length).toBeLessThanOrEqual(8);
    expect(demoSearch("零结果测试词", 5).data).toEqual([]);
    expect(demoSearch("儿童保温杯", 10).data.length).toBe(4);
  });
});

describe("demoLlmContent", () => {
  it("returns valid attribution JSON", () => {
    const json = JSON.parse(demoLlmContent([
      { role: "system", content: "你是电商搜索 badcase 归因助手。只输出 JSON。" },
      { role: "user", content: "```json\n{\"query\":\"无线蓝牙耳机\"}\n```" },
    ]));
    expect(json.category).toBe("召回");
    expect(json.confidence).toBeGreaterThan(0);
    expect(typeof json.hypothesis).toBe("string");
  });

  it("returns schema-valid cluster attribution for the cluster prompt", () => {
    const messages = [
      { role: "system", content: CLUSTER_ATTRIBUTION_SYSTEM_PROMPT },
      {
        role: "user",
        content:
          '```json\n{"cluster":{"title":"品牌英文缩写未互通","signalBucket":"low_relevance","caseCount":2,"affectedPv":620},"cases":[{"caseId":"cas_01","query":"iphone16pro","symptomTags":["brand_model_mismatch"],"reasons":["配件排前"],"affectedPv":400,"snapshotId":"snap_01"},{"caseId":"cas_02","query":"苹果16 Pro","symptomTags":[],"reasons":[],"affectedPv":220}]}\n```',
      },
    ];
    const content = demoLlmContent(messages);
    const parsed = clusterAttributionSchema.parse(JSON.parse(content));
    expect(parsed.root_cause_category).toBe("synonym");
    expect(parsed.recommendation.length).toBeGreaterThan(0);
    expect(parsed.evidence_refs).toEqual([
      "case:cas_01",
      "case:cas_02",
      "snapshot:snap_01",
    ]);
    expect(demoLlmContent(messages)).toBe(content);
  });

  it("falls back to an ok payload for unsupported prompts", () => {
    const fallback = JSON.parse(demoLlmContent([
      { role: "system", content: "未知用途" },
      { role: "user", content: "```json\n{\"query\":\"猫粮\"}\n```" },
    ]));
    expect(fallback).toEqual({ ok: true });
  });
});
