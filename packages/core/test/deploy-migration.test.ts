import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const drizzleDir = fileURLToPath(new URL("../drizzle", import.meta.url));

type RunWrangler = (args: string[]) => {
  status: number | null;
  stdout: string;
  stderr: string;
};

type MigrateModule = {
  GAP_FIRST: string;
  GAP_SECOND: string;
  selectStagedSqlFiles: (files: string[]) => string[];
  renderStagedConfig: (configText: string, stagedDir: string) => string;
  buildHashUpdateStatements: (rows: { id: string; query: string }[]) => string[];
  migrateD1: (options: {
    binding?: string;
    env?: string;
    config?: string;
    workerDir?: string;
    drizzleDir?: string;
    credentialKey?: string;
    log?: (message: string) => void;
    runWrangler?: RunWrangler;
  }) => void;
};

async function loadScript(): Promise<MigrateModule> {
  // @ts-expect-error -- deployment helper is plain ESM without declarations.
  return (await import("../../worker/scripts/migrate-d1.mjs")) as MigrateModule;
}

const CONFIG = `name = "caseloop"
main = "src/index.ts"

[[d1_databases]]
binding = "DB"
migrations_dir = "../core/drizzle"

[env.demo]
name = "caseloop"

[[env.demo.d1_databases]]
binding = "DB"
migrations_dir = "../core/drizzle"
`;

const ABC_HASH =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

function setupWorker(): { dir: string; configPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "caseloop-migrate-test-"));
  dirs.push(dir);
  const configPath = join(dir, "wrangler.toml");
  writeFileSync(configPath, CONFIG);
  return { dir, configPath };
}

interface FakeState {
  applied: string[];
  cases: { id: string; query: string }[];
  hashed: Map<string, string>;
  calls: string[][];
  configPath: string;
}

function createFakeWrangler(state: FakeState): RunWrangler {
  return (args) => {
    state.calls.push(args);
    if (args[0] === "d1" && args[1] === "migrations" && args[2] === "apply") {
      const configPath = args[args.indexOf("--config") + 1];
      if (configPath !== state.configPath) {
        const text = readFileSync(configPath!, "utf8");
        expect(text).toContain("migrations_dir = ");
        if (!state.applied.includes("0008a_governance_cleanup.sql")) {
          state.applied.push("0008a_governance_cleanup.sql");
        }
      } else {
        if (!state.applied.includes("0008b_governance_constraints.sql")) {
          state.applied.push("0008b_governance_constraints.sql");
        }
        if (!state.applied.includes("0010_cold_guardian.sql")) {
          state.applied.push("0010_cold_guardian.sql");
        }
      }
      return { status: 0, stdout: "", stderr: "" };
    }

    if (args[0] === "d1" && args[1] === "execute") {
      const commandIndex = args.indexOf("--command");
      if (commandIndex !== -1) {
        const sql = args[commandIndex + 1]!;
        let results: unknown[] = [];
        if (sql.includes("name = 'd1_migrations'")) {
          results = state.applied.length > 0 ? [{ name: "d1_migrations" }] : [];
        } else if (sql.includes("SELECT name FROM d1_migrations")) {
          results = state.applied.map((name) => ({ name }));
        } else if (sql.includes("name = 'qj_integrations'")) {
          results = [];
        } else if (sql.includes("SELECT id, query FROM cases")) {
          results = state.cases.filter((row) => !state.hashed.has(row.id));
        } else {
          throw new Error(`unexpected query: ${sql}`);
        }
        return {
          status: 0,
          stdout: JSON.stringify([{ success: true, results }]),
          stderr: "",
        };
      }
      const fileIndex = args.indexOf("--file");
      if (fileIndex !== -1) {
        const sql = readFileSync(args[fileIndex + 1]!, "utf8");
        const update =
          /UPDATE cases SET query_hash = '([0-9a-f]+)' WHERE id = '((?:[^']|'')*)'/g;
        for (const match of sql.matchAll(update)) {
          state.hashed.set(match[2]!.replaceAll("''", "'"), match[1]!);
        }
        return { status: 0, stdout: "", stderr: "" };
      }
    }

    throw new Error(`unexpected wrangler args: ${args.join(" ")}`);
  };
}

describe("remote D1 migration helper", () => {
  it("stages only the migrations up to 0008a", async () => {
    const mod = await loadScript();
    expect(
      mod.selectStagedSqlFiles([
        "0010_cold_guardian.sql",
        "0008b_governance_constraints.sql",
        "0008a_governance_cleanup.sql",
        "0007_aberrant_scream.sql",
        "meta",
      ]),
    ).toEqual(["0007_aberrant_scream.sql", "0008a_governance_cleanup.sql"]);
  });

  it("rewrites every migrations_dir to the staged directory", async () => {
    const mod = await loadScript();
    const rendered = mod.renderStagedConfig(CONFIG, "/tmp/staged-migrations");
    expect(
      rendered.match(/migrations_dir = "\/tmp\/staged-migrations"/g),
    ).toHaveLength(2);
    expect(rendered).not.toContain("../core/drizzle");
  });

  it("builds escaped hash updates with the D2 algorithm", async () => {
    const mod = await loadScript();
    const statements = mod.buildHashUpdateStatements([
      { id: "c'1", query: "  ABC " },
    ]);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain(ABC_HASH);
    expect(statements[0]).toContain("'c''1'");
    expect(statements[0]).toContain(
      "(query_hash IS NULL OR trim(query_hash) = '')",
    );
  });

  it("backfills before applying 0008b when 0008a is already applied", async () => {
    const mod = await loadScript();
    const { dir, configPath } = setupWorker();
    const state: FakeState = {
      applied: ["0008a_governance_cleanup.sql"],
      cases: [
        { id: "c1", query: "  ABC " },
        { id: "c2", query: "苹果　16　Pro" },
      ],
      hashed: new Map(),
      calls: [],
      configPath,
    };

    mod.migrateD1({
      workerDir: dir,
      drizzleDir,
      env: "demo",
      config: "wrangler.toml",
      runWrangler: createFakeWrangler(state),
      log: () => {},
    });

    expect(state.hashed.get("c1")).toBe(ABC_HASH);
    expect(state.hashed.size).toBe(2);
    expect(state.applied).toEqual([
      "0008a_governance_cleanup.sql",
      "0008b_governance_constraints.sql",
      "0010_cold_guardian.sql",
    ]);
    const applyCalls = state.calls.filter((args) => args[1] === "migrations");
    expect(applyCalls).toHaveLength(1);
    const backfillIndex = state.calls.findIndex((args) =>
      args.includes("--file"),
    );
    const applyIndex = state.calls.findIndex((args) => args[1] === "migrations");
    expect(backfillIndex).toBeGreaterThan(-1);
    expect(backfillIndex).toBeLessThan(applyIndex);
  });

  it("applies through 0008a, backfills, then applies the rest on a fresh DB", async () => {
    const mod = await loadScript();
    const { dir, configPath } = setupWorker();
    const state: FakeState = {
      applied: [],
      cases: [{ id: "c1", query: "  ABC " }],
      hashed: new Map(),
      calls: [],
      configPath,
    };

    mod.migrateD1({
      workerDir: dir,
      drizzleDir,
      config: "wrangler.toml",
      runWrangler: createFakeWrangler(state),
      log: () => {},
    });

    expect(state.hashed.get("c1")).toBe(ABC_HASH);
    expect(state.applied).toEqual([
      "0008a_governance_cleanup.sql",
      "0008b_governance_constraints.sql",
      "0010_cold_guardian.sql",
    ]);
    const applyCalls = state.calls.filter((args) => args[1] === "migrations");
    expect(applyCalls).toHaveLength(2);
    const firstConfig =
      applyCalls[0]![applyCalls[0]!.indexOf("--config") + 1];
    const secondConfig =
      applyCalls[1]![applyCalls[1]!.indexOf("--config") + 1];
    expect(firstConfig).not.toBe(configPath);
    expect(secondConfig).toBe(configPath);
    const firstApplyIndex = state.calls.indexOf(applyCalls[0]!);
    const backfillIndex = state.calls.findIndex((args) =>
      args.includes("--file"),
    );
    const secondApplyIndex = state.calls.indexOf(applyCalls[1]!);
    expect(firstApplyIndex).toBeLessThan(backfillIndex);
    expect(backfillIndex).toBeLessThan(secondApplyIndex);
    expect(readdirSync(dir)).toEqual(["wrangler.toml"]);
  });
});
