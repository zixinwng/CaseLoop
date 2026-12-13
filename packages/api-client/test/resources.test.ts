import { describe, expect, it, vi } from "vitest";
import { createClient } from "../src/index.js";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("resources", () => {
  it("calls the expected actions for typed helpers", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/actions/meta")) {
        return json({
          actions: [
            {
              name: "case.list",
              description: "List cases",
              inputJsonSchema: { type: "object" },
              permission: { kind: "public" },
              trustDefault: "auto",
            },
          ],
        });
      }
      if (url.endsWith("/actions/case.summary")) {
        return json({ total: 0 });
      }
      if (url.endsWith("/actions/case.export")) {
        return json({ rowCount: 0, content: "" });
      }
      if (url.endsWith("/actions/case.statsByVariant")) {
        return json({
          variants: [],
          untagged: { total: 0, byStatus: {}, bySeverity: {} },
        });
      }
      return json({ ok: true });
    });
    const client = createClient({
      baseUrl: "https://cl.example.com",
      token: "cl_test",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await client.case.summary();
    await client.case.export({ status: "new" });
    await client.case.statsByVariant({ openOnly: true, statuses: ["new"] });
    const actions = await client.meta();

    const calls = fetchMock.mock.calls.map(([input, init]) => ({
      url: String(input),
      method: (init as RequestInit | undefined)?.method,
      body: (init as RequestInit | undefined)?.body,
    }));
    expect(calls).toEqual([
      {
        url: "https://cl.example.com/v1/actions/case.summary",
        method: "POST",
        body: "{}",
      },
      {
        url: "https://cl.example.com/v1/actions/case.export",
        method: "POST",
        body: JSON.stringify({ status: "new" }),
      },
      {
        url: "https://cl.example.com/v1/actions/case.statsByVariant",
        method: "POST",
        body: JSON.stringify({ openOnly: true, statuses: ["new"] }),
      },
      {
        url: "https://cl.example.com/v1/actions/meta",
        method: "GET",
        body: undefined,
      },
    ]);
    expect(actions[0]?.name).toBe("case.list");
  });

  it("exposes governance, ingest and cluster helpers", async () => {
    const fetchMock = vi.fn(async () => json({ ok: true }));
    const client = createClient({
      baseUrl: "https://cl.example.com",
      token: "cl_test",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await client.case.update({ id: "cas_1", severity: "high" });
    await client.ingest({
      source: "online_signal",
      items: [{ query: "iphone16pro" }],
    });
    await client.importCases({ content: "query\nx\n", dry_run: true });
    await client.qj.sync({ round_id: "rnd_1" });
    await client.cluster.list({ status: "open,attributed", limit: 20 });
    await client.cluster.get({ cluster_id: "clu_1" });
    await client.cluster.update({ cluster_id: "clu_1", title: "Renamed" });
    await client.cluster.merge({ cluster_ids: ["clu_1", "clu_2"] });
    await client.cluster.split({ cluster_id: "clu_1", case_ids: ["cas_1"] });
    await client.cluster.recluster({ cluster_id: "clu_1" });
    await client.dashboard.summary();
    await client.sisterLink.list();
    await client.sisterLink.create({
      type: "queryjudge",
      name: "QueryJudge",
      token: "secret",
    });
    await client.sisterLink.update({ id: "lnk_1", enabled: false });
    await client.sisterLink.delete({ id: "lnk_1" });

    const calls = fetchMock.mock.calls.map(([input, init]) => ({
      url: String(input),
      body: (init as RequestInit | undefined)?.body,
    }));
    expect(calls.map((call) => call.url.split("/actions/")[1])).toEqual([
      "case.update",
      "case.ingest",
      "case.import",
      "qj.sync",
      "cluster.list",
      "cluster.get",
      "cluster.update",
      "cluster.merge",
      "cluster.split",
      "cluster.recluster",
      "dashboard.summary",
      "sisterLink.list",
      "sisterLink.create",
      "sisterLink.update",
      "sisterLink.delete",
    ]);
    expect(JSON.parse(String(calls[1]?.body))).toEqual({
      source: "online_signal",
      items: [{ query: "iphone16pro" }],
    });
    expect(JSON.parse(String(calls[4]?.body))).toEqual({
      status: "open,attributed",
      limit: 20,
    });
    expect(JSON.parse(String(calls[10]?.body))).toEqual({});
  });

  it("uses the configured /api prefix", async () => {
    const fetchMock = vi.fn(async () => json({ rows: [] }));
    const client = createClient({
      baseUrl: "https://cl.example.com",
      token: "cl_test",
      apiPrefix: "/api",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await client.case.list();

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://cl.example.com/api/actions/case.list",
    );
  });
});
