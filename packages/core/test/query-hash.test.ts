import { describe, expect, it } from "vitest";
import { computeQueryHash, normalizeQuery } from "../src/domain/query-hash";

describe("query_hash D2 vectors", () => {
  it("matches the four cross-project contract vectors byte for byte", async () => {
    const vectors: [string, string, string][] = [
      [
        "  iPhone 16  Pro  ",
        "iphone 16 pro",
        "db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307",
      ],
      [
        "苹果　16　Pro",
        "苹果 16 pro",
        "661435ad6f6b852d6f8ec6368d3ddeba31069cf692441ea94abb499700226dcc",
      ],
      [
        "  ＡＢＣ  ",
        "abc",
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      ],
      [
        "iphone16pro",
        "iphone16pro",
        "e8691a224ac772ab3e7359c254b36c7a656f46ddde0396f4d4efba22940af238",
      ],
    ];

    for (const [raw, normalized, hash] of vectors) {
      expect(normalizeQuery(raw)).toBe(normalized);
      expect(await computeQueryHash(raw)).toBe(hash);
    }
  });

  it("normalizes Unicode whitespace, full-width characters and case", () => {
    expect(normalizeQuery("  甲\t\n 乙\u00a0丙  ")).toBe("甲 乙 丙");
    expect(normalizeQuery("ｉＰｈｏｎｅ　１６")).toBe("iphone 16");
    expect(normalizeQuery("MiXeD CaSe")).toBe("mixed case");
  });

  it("hashes the empty string deterministically", async () => {
    expect(normalizeQuery("   ")).toBe("");
    expect(await computeQueryHash("   ")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("is stable across equivalent raw spellings", async () => {
    const first = await computeQueryHash("  iPhone 16  Pro  ");
    const second = await computeQueryHash("iphone　16　pro");
    expect(first).toBe(second);
  });
});
