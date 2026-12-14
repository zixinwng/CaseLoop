import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { run, type RunDeps } from "../src/commands.js";
import { configPath, writeConfigFile } from "../src/config.js";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cl-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface Harness {
  deps: RunDeps;
  stdout: string[];
  stderr: string[];
}

function deps(
  client: RunDeps["client"],
  overrides: Partial<RunDeps> = {},
): Harness {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const runDeps: RunDeps = {
    client,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    cwd: tempDir(),
    env: {},
    homedir: tempDir(),
    ...overrides,
  };
  return { deps: runDeps, stdout, stderr };
}

function stubClient(result: unknown = { id: "c1" }) {
  return { request: vi.fn(async () => result) };
}

describe("run", () => {
  it("runs case.create through the api client", async () => {
    const client = stubClient({ id: "c1" });
    const harness = deps(client);
    const code = await run(
      ["case", "create", "--query", "蓝牙耳机"],
      harness.deps,
    );

    expect(code).toBe(0);
    expect(client.request).toHaveBeenCalledWith("case.create", {
      query: "蓝牙耳机",
    });
    expect(harness.stdout.join("\n")).toContain("c1");
    expect(harness.stderr).toEqual([]);
  });

  it("maps case commands onto the expected actions", async () => {
    const client = stubClient({ id: "c1" });
    const harness = deps(client);

    expect(await run(["case", "get", "c1"], harness.deps)).toBe(0);
    expect(await run(["case", "list", "--status", "new"], harness.deps)).toBe(
      0,
    );
    expect(
      await run(["case", "transition", "c1", "--to", "fixing"], harness.deps),
    ).toBe(0);
    expect(await run(["patrol", "run", "task-1"], harness.deps)).toBe(2);
    expect(await run(["regression", "run", "c1"], harness.deps)).toBe(2);

    expect(client.request).toHaveBeenNthCalledWith(1, "case.get", { id: "c1" });
    expect(client.request).toHaveBeenNthCalledWith(2, "case.list", {
      status: "new",
    });
    expect(client.request).toHaveBeenNthCalledWith(3, "case.transition", {
      id: "c1",
      to: "fixing",
    });
    expect(client.request).toHaveBeenCalledTimes(3);
  });

  it("prints JSON for list output when --json is set", async () => {
    const rows = [{ id: "c1", query: "耳机", status: "new" }];
    const client = stubClient({ rows });
    const harness = deps(client);

    expect(await run(["case", "list", "--json"], harness.deps)).toBe(0);

    expect(JSON.parse(harness.stdout.join("\n"))).toEqual({ rows });
  });

  it("redacts tokens and returns exit 1 for API errors", async () => {
    const client = {
      request: vi.fn(async () => {
        throw new Error("failed with cl_secret");
      }),
    };
    const harness = deps(client, { token: "cl_secret" });

    const code = await run(["case", "get", "c1"], harness.deps);

    expect(code).toBe(1);
    const errorText = harness.stderr.join("\n");
    expect(errorText).toContain("<redacted>");
    expect(errorText).not.toContain("cl_secret");
  });

  it("returns exit 2 for usage errors without calling the client", async () => {
    const client = stubClient();
    const harness = deps(client);

    expect(await run(["case", "get"], harness.deps)).toBe(2);
    expect(await run(["case", "transition", "c1"], harness.deps)).toBe(2);
    expect(await run(["nope"], harness.deps)).toBe(2);
    expect(await run([], harness.deps)).toBe(2);
    expect(await run(["case", "list", "--nope"], harness.deps)).toBe(2);
    expect(client.request).not.toHaveBeenCalled();
    expect(harness.stderr.join("\n")).toContain("error:");
  });

  it("exports cases to a file through the injected client", async () => {
    const dir = tempDir();
    const client = stubClient({
      filename: "cases.csv",
      contentType: "text/csv; charset=utf-8",
      content: "id,query\nc1,耳机\n",
      rowCount: 1,
      truncated: false,
    });
    const harness = deps(client, { cwd: dir, stdout: vi.fn() });
    const lines: string[] = [];
    harness.deps.stdout = (line) => lines.push(line);

    const code = await run(
      ["export", "cases", "-o", "out.csv", "--format", "csv"],
      harness.deps,
    );

    expect(code).toBe(0);
    expect(client.request).toHaveBeenCalledWith("case.export", {});
    expect(readFileSync(join(dir, "out.csv"), "utf8")).toBe(
      "id,query\nc1,耳机\n",
    );
    expect(lines.join("\n")).toContain("out.csv");
  });

  it("writes export CSV to stdout when no output file is given", async () => {
    const client = stubClient({
      filename: "cases.csv",
      contentType: "text/csv; charset=utf-8",
      content: "id,query\nc1,耳机\n",
      rowCount: 1,
      truncated: false,
    });
    const harness = deps(client);

    expect(await run(["export", "cases", "--format", "csv"], harness.deps)).toBe(
      0,
    );
    expect(harness.stdout.join("")).toBe("id,query\nc1,耳机\n");
  });

  it("shows config with the token redacted and reports the path", async () => {
    const home = tempDir();
    const path = configPath({}, home);
    writeConfigFile(path, {
      baseUrl: "https://cl.example.com",
      token: "cl_secret",
    });
    const harness = deps(undefined, { homedir: home });

    expect(await run(["config", "show", "--json"], harness.deps)).toBe(0);
    expect(harness.stdout.join("\n")).toContain("<redacted>");
    expect(harness.stdout.join("\n")).not.toContain("cl_secret");

    const pathHarness = deps(undefined, { homedir: home });
    expect(await run(["config", "path"], pathHarness.deps)).toBe(0);
    expect(pathHarness.stdout.join("\n")).toContain(path);
  });

  it("persists config set values with owner-only permissions", async () => {
    const home = tempDir();
    const harness = deps(undefined, { homedir: home });

    const code = await run(
      [
        "config",
        "set",
        "--base-url",
        "https://cl.example.com",
        "--token",
        "cl_secret",
        "--timeout",
        "2500",
      ],
      harness.deps,
    );

    expect(code).toBe(0);
    const path = configPath({}, home);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      baseUrl: "https://cl.example.com",
      token: "cl_secret",
      timeoutMs: 2500,
    });
    expect(harness.stdout.join("\n")).toContain(path);
  });

  it("prints help and version with exit 0", async () => {
    const harness = deps(undefined);

    expect(await run(["--help"], harness.deps)).toBe(0);
    const usage = harness.stdout.join("\n");
    expect(usage).toContain("Usage");
    expect(usage).toContain("cluster list");
    expect(usage).toContain("ingest");
    expect(usage).toContain("import");
    expect(usage).toContain("qj sync");

    const versionHarness = deps(undefined);
    expect(await run(["-v"], versionHarness.deps)).toBe(0);
    expect(versionHarness.stdout.join("\n")).toMatch(/\d+\.\d+\.\d+/);
  });

  it("maps cluster commands onto the expected actions", async () => {
    const client = stubClient({ clusters: [], next_cursor: null });
    const harness = deps(client);

    expect(
      await run(
        [
          "cluster",
          "list",
          "--status",
          "open,attributed",
          "--root-cause",
          "synonym",
          "--signal-bucket",
          "low_relevance",
          "--assignee",
          "u1",
          "--q",
          "iphone",
          "--limit",
          "5",
        ],
        harness.deps,
      ),
    ).toBe(0);
    expect(await run(["cluster", "get", "clu_1"], harness.deps)).toBe(0);
    expect(
      await run(
        ["cluster", "merge", "clu_1", "clu_2", "--target", "clu_2"],
        harness.deps,
      ),
    ).toBe(0);
    expect(
      await run(
        ["cluster", "split", "clu_1", "--case", "cas_1", "--case", "cas_2"],
        harness.deps,
      ),
    ).toBe(0);
    expect(await run(["cluster", "attribute", "clu_1"], harness.deps)).toBe(0);
    expect(
      await run(
        ["cluster", "push", "clu_1", "--idempotency-key", "idem-1"],
        harness.deps,
      ),
    ).toBe(0);

    expect(client.request).toHaveBeenNthCalledWith(1, "cluster.list", {
      status: "open,attributed",
      root_cause_category: "synonym",
      signal_bucket: "low_relevance",
      assignee_id: "u1",
      q: "iphone",
      limit: 5,
    });
    expect(client.request).toHaveBeenNthCalledWith(2, "cluster.get", {
      cluster_id: "clu_1",
    });
    expect(client.request).toHaveBeenNthCalledWith(3, "cluster.merge", {
      cluster_ids: ["clu_1", "clu_2"],
      target_cluster_id: "clu_2",
    });
    expect(client.request).toHaveBeenNthCalledWith(4, "cluster.split", {
      cluster_id: "clu_1",
      case_ids: ["cas_1", "cas_2"],
    });
    expect(client.request).toHaveBeenNthCalledWith(5, "cluster.runAttribution", {
      cluster_id: "clu_1",
    });
    expect(client.request).toHaveBeenNthCalledWith(6, "cluster.pushToRulePilot", {
      cluster_id: "clu_1",
      idempotency_key: "idem-1",
    });
  });

  it("requires --case for cluster split and at least two ids for merge", async () => {
    const client = stubClient();
    const harness = deps(client);

    expect(await run(["cluster", "split", "clu_1"], harness.deps)).toBe(2);
    expect(await run(["cluster", "merge", "clu_1"], harness.deps)).toBe(2);
    expect(client.request).not.toHaveBeenCalled();
  });

  it("ingests a JSON batch file and imports CSV content", async () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "batch.json"),
      JSON.stringify({
        source: "online_signal",
        items: [{ query: "iphone16pro", affected_pv: 12 }],
      }),
    );
    writeFileSync(join(dir, "cases.csv"), "query\n蓝牙耳机\n");

    const client = stubClient({ ingested: 1, deduplicated: 0, cluster_ids: [] });
    const harness = deps(client, { cwd: dir });

    expect(await run(["ingest", "--file", "batch.json"], harness.deps)).toBe(0);
    expect(client.request).toHaveBeenNthCalledWith(1, "case.ingest", {
      source: "online_signal",
      items: [{ query: "iphone16pro", affected_pv: 12 }],
    });

    expect(
      await run(
        [
          "import",
          "--file",
          "cases.csv",
          "--format",
          "csv",
          "--dry-run",
          "--skip-invalid",
        ],
        harness.deps,
      ),
    ).toBe(0);
    expect(client.request).toHaveBeenNthCalledWith(2, "case.import", {
      content: "query\n蓝牙耳机\n",
      format: "csv",
      dry_run: true,
      skip_invalid: true,
    });
  });

  it("reports a missing ingest file as a usage error", async () => {
    const client = stubClient();
    const harness = deps(client);

    expect(await run(["ingest", "--file", "missing.json"], harness.deps)).toBe(
      2,
    );
    expect(client.request).not.toHaveBeenCalled();
    expect(harness.stderr.join("\n")).toContain("missing.json");
  });

  it("syncs a QueryJudge round through qj.sync", async () => {
    const client = stubClient({
      round_id: "rnd_1",
      ingested: 2,
      deduplicated: 0,
      cluster_ids: [],
    });
    const harness = deps(client);

    expect(
      await run(
        ["qj", "sync", "--round-id", "rnd_1", "--max-score", "1.5"],
        harness.deps,
      ),
    ).toBe(0);
    expect(client.request).toHaveBeenCalledWith("qj.sync", {
      round_id: "rnd_1",
      max_score: 1.5,
    });
  });
});
