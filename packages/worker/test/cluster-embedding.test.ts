/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { describe, expect, it } from "vitest";
import {
  centroidCompatible,
  cosineSimilarity,
  embedText,
  mergeCentroid,
  parseCentroid,
  serializeCentroid,
  tryEmbedText,
  type EmbeddingProviderConfig,
} from "@caseloop/core/cluster/embedding";

const provider: EmbeddingProviderConfig = {
  type: "openai_compat",
  baseUrl: "https://embed.example.com/",
  model: "text-embedding-3-small",
  apiKey: "embed-secret",
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("L2 embedding primitives", () => {
  it("calls an OpenAI-compatible embedding endpoint and normalises the vector", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return jsonResponse({ data: [{ embedding: [3, 4] }] });
    }) as typeof fetch;

    const centroid = await embedText(
      { fetchFn },
      provider,
      "iphone 16 pro",
    );
    expect(calls[0]?.url).toBe("https://embed.example.com/embeddings");
    expect(calls[0]?.init.method).toBe("POST");
    expect(
      (calls[0]?.init.headers as Record<string, string>).authorization,
    ).toBe("Bearer embed-secret");
    expect(centroid).toMatchObject({ model: provider.model, dim: 2 });
    expect(centroid.vector[0]).toBeCloseTo(0.6);
    expect(centroid.vector[1]).toBeCloseTo(0.8);
  });

  it("computes cosine similarity and treats mismatched dimensions as 0", () => {
    expect(cosineSimilarity([1, 0], [0.9, Math.sqrt(1 - 0.81)])).toBeCloseTo(
      0.9,
    );
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });

  it("updates the centroid incrementally", () => {
    const previous = {
      model: provider.model,
      dim: 2,
      vector: [1, 0],
    };
    const merged = mergeCentroid(previous, [0, 1], 1);
    expect(merged.vector[0]).toBeCloseTo(Math.SQRT1_2);
    expect(merged.vector[1]).toBeCloseTo(Math.SQRT1_2);
    expect(merged.dim).toBe(2);
  });

  it("detects model and dimension mismatches", () => {
    const centroid = {
      model: "model-a",
      dim: 2,
      vector: [1, 0],
    };
    expect(centroidCompatible(centroid, "model-a", 2)).toBe(true);
    expect(centroidCompatible(centroid, "model-b", 2)).toBe(false);
    expect(centroidCompatible(centroid, "model-a", 3)).toBe(false);
  });

  it("round-trips the persisted centroid JSON", () => {
    const centroid = { model: "m", dim: 2, vector: [0.6, 0.8] };
    const raw = serializeCentroid(centroid);
    expect(JSON.parse(raw)).toEqual(centroid);
    expect(parseCentroid(raw)).toEqual(centroid);
    expect(parseCentroid("not json")).toBeNull();
    expect(parseCentroid(null)).toBeNull();
  });

  it("degrades to null when the call times out, fails or returns garbage", async () => {
    const timeoutFetch = (async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    }) as typeof fetch;
    await expect(
      tryEmbedText({ fetchFn: timeoutFetch }, provider, "q"),
    ).resolves.toBeNull();

    const errorFetch = (async () => jsonResponse({}, 500)) as typeof fetch;
    await expect(
      tryEmbedText({ fetchFn: errorFetch }, provider, "q"),
    ).resolves.toBeNull();

    const badFetch = (async () =>
      jsonResponse({ data: [{ embedding: [] }] })) as typeof fetch;
    await expect(
      tryEmbedText({ fetchFn: badFetch }, provider, "q"),
    ).resolves.toBeNull();
  });
});
