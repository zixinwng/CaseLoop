import { describe, expect, it } from "vitest";
import {
  qjLowScoreQueries,
  type QjConfig,
} from "@caseloop/core/qj/client";

interface FetchCall {
  url: string;
  init: RequestInit;
}

function stubFetch(
  impl: (url: string, init: RequestInit) => Promise<Response> | Response,
): { fetchFn: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const requestInit = init ?? {};
    calls.push({ url, init: requestInit });
    return impl(url, requestInit);
  }) as typeof fetch;
  return { fetchFn, calls };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const config: QjConfig = {
  baseUrl: "https://qj.example.com/",
  projectId: "project-1",
  token: "qj-secret-token",
  defaultMaxScore: 1.5,
};

describe("queryjudge read-only client", () => {
  it("pulls low-score queries with Bearer auth, paging and a timeout", async () => {
    const { fetchFn, calls } = stubFetch(() =>
      jsonResponse({
        queries: [
          {
            query_id: "q_01",
            query: "苹果16",
            query_hash: "ignored",
            avg_score: 0.5,
            symptom_tags: ["category_mismatch"],
            reasons: ["首位返回手机壳配件"],
            daily_pv: 120,
          },
        ],
        next_cursor: "cursor-2",
      }),
    );

    const page = await qjLowScoreQueries(
      config,
      "round/1",
      { maxScore: 1.5, limit: 100, cursor: "cursor-1" },
      fetchFn,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://qj.example.com/v1/rounds/round%2F1/low-score-queries?max_score=1.5&limit=100&cursor=cursor-1",
    );
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[0]?.init.signal).toBeDefined();
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer qj-secret-token");
    expect(page.next_cursor).toBe("cursor-2");
    expect(page.queries[0]?.symptom_tags).toEqual(["category_mismatch"]);
  });

  it("defaults max_score to the link config and limit to 100", async () => {
    const { fetchFn, calls } = stubFetch(() =>
      jsonResponse({ queries: [] }),
    );
    const page = await qjLowScoreQueries(config, "r1", {}, fetchFn);
    expect(calls[0]?.url).toContain("max_score=1.5&limit=100");
    expect(page).toEqual({ queries: [], next_cursor: null });
  });

  it("maps non-2xx responses to QjError with the upstream code", async () => {
    const { fetchFn } = stubFetch(() =>
      jsonResponse({ error: "round_not_found" }, 404),
    );
    await expect(qjLowScoreQueries(config, "r1", {}, fetchFn)).rejects.toMatchObject({
      status: 404,
      code: "round_not_found",
    });
  });

  it("falls back to http_<status> when the error body has no code", async () => {
    const { fetchFn } = stubFetch(() => new Response("boom", { status: 503 }));
    await expect(qjLowScoreQueries(config, "r1", {}, fetchFn)).rejects.toMatchObject({
      status: 503,
      code: "http_503",
    });
  });

  it("rejects an unexpected response shape as invalid_response", async () => {
    const { fetchFn } = stubFetch(() => jsonResponse({ nope: true }));
    await expect(qjLowScoreQueries(config, "r1", {}, fetchFn)).rejects.toMatchObject({
      status: 502,
      code: "invalid_response",
    });
  });
});
