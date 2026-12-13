import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

const drizzleDir = fileURLToPath(new URL("../drizzle", import.meta.url));

type ScriptModule = {
  backfillQueryHash: (
    db: Database.Database,
    options?: { batchSize?: number; dryRun?: boolean },
  ) => { scanned: number; updated: number };
  hashQuery: (raw: string) => string;
};
type MigrateModule = {
  encryptSecret: (plaintext: string, key: string) => string;
  migrateQjIntegrations: (
    db: Database.Database,
    options: { credentialKey?: string },
  ) => { migrated: number; skipped: number; failed: number };
};

async function loadScripts(): Promise<{ backfill: ScriptModule; migrate: MigrateModule }> {
  // @ts-expect-error -- migration tooling is plain ESM without declarations.
  const backfill = (await import("../scripts/backfill-query-hash.mjs")) as ScriptModule;
  // @ts-expect-error -- migration tooling is plain ESM without declarations.
  const migrate = (await import("../scripts/migrate-qj-integrations.mjs")) as MigrateModule;
  return { backfill, migrate };
}

function applyFile(db: Database.Database, file: string): void {
  const sqlText = readFileSync(join(drizzleDir, file), "utf8");
  for (const statement of sqlText.split("--> statement-breakpoint")) {
    const text = statement.trim();
    if (text.length > 0) db.exec(text);
  }
}

/** Applies 0000..0007 so the test starts from the legacy production shape. */
function applyLegacyMigrations(db: Database.Database): void {
  const files = readdirSync(drizzleDir)
    .filter((file) => file.endsWith(".sql") && file < "0008")
    .sort();
  for (const file of files) applyFile(db, file);
}

const KEY = "11".repeat(32);

function legacySeed(db: Database.Database, encryptSecret: MigrateModule["encryptSecret"]): void {
  db.exec(`
    INSERT INTO tenants (id, name) VALUES ('t1', 'Tenant 1'), ('t2', 'Tenant 2');
    INSERT INTO cases (id, tenant_id, query, source, status, recurrence_count)
    VALUES
      ('c1', 't1', '  iPhone 16  Pro  ', 'webhook', 'verified', 2),
      ('c2', 't1', '苹果　16　Pro', 'patrol', 'new', 0);
    INSERT INTO snapshots (id, tenant_id, case_id, connector_id, query, items, trigger)
    VALUES
      ('s1', 't1', 'c1', 'conn', 'iPhone', '[]', 'patrol'),
      ('s2', 't1', 'c2', 'conn', '苹果', '[]', 'regression');
    INSERT INTO llm_providers (id, tenant_id, name, purpose, type, model)
    VALUES
      ('l1', 't1', 'p', 'patrol', 'openai_compat', 'm'),
      ('l2', 't1', 'r', 'regression', 'openai_compat', 'm'),
      ('l3', 't1', 'd', 'description', 'openai_compat', 'm');
    INSERT INTO queue_jobs (id, queue, body, available_at)
    VALUES ('q1', 'case-patrol', '{}', 0), ('q2', 'case-regression', '{}', 0),
           ('q3', 'case-enrich', '{}', 0);
    INSERT INTO patrol_queries (id, tenant_id, query, layer) VALUES ('pq1', 't1', 'q', '核心词');
  `);
  const config = JSON.stringify({
    baseUrl: "https://qj.example.com",
    projectId: "proj_01",
    token: "qj-token",
    judgingMode: "human_llm",
    llmConfigIds: ["x"],
  });
  db.prepare("INSERT INTO qj_integrations (tenant_id, config) VALUES (?, ?)").run(
    "t1",
    encryptSecret(config, KEY),
  );
  db.prepare("INSERT INTO qj_integrations (tenant_id, config) VALUES (?, ?)").run(
    "t2",
    "enc:v1:broken:broken",
  );
}

describe("governance migration", () => {
  it("maps legacy data, backfills hashes and drops the old assets", async () => {
    const { backfill, migrate } = await loadScripts();
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyLegacyMigrations(db);
    legacySeed(db, migrate.encryptSecret);

    applyFile(db, "0008a_governance_cleanup.sql");
    const dryRun = backfill.backfillQueryHash(db, { dryRun: true });
    expect(dryRun.updated).toBe(2);
    expect(
      (db.prepare("SELECT query_hash FROM cases WHERE id = 'c1'").get() as {
        query_hash: string | null;
      }).query_hash,
    ).toBeNull();

    const backfilled = backfill.backfillQueryHash(db);
    expect(backfilled.updated).toBe(2);
    expect(backfill.backfillQueryHash(db).scanned).toBe(0);
    expect(
      (db.prepare("SELECT query_hash FROM cases WHERE id = 'c1'").get() as {
        query_hash: string;
      }).query_hash,
    ).toBe("db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307");

    const qj = migrate.migrateQjIntegrations(db, { credentialKey: KEY });
    expect(qj.migrated).toBe(1);
    expect(qj.failed).toBe(1);

    applyFile(db, "0008b_governance_constraints.sql");

    const cases = db
      .prepare(
        "SELECT id, source, status, occurrence_count, query_hash FROM cases ORDER BY id",
      )
      .all() as {
      id: string;
      source: string;
      status: string;
      occurrence_count: number;
      query_hash: string;
    }[];
    expect(cases).toEqual([
      {
        id: "c1",
        source: "feedback",
        status: "verified",
        occurrence_count: 3,
        query_hash:
          "db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307",
      },
      {
        id: "c2",
        source: "online_signal",
        status: "new",
        occurrence_count: 1,
        query_hash:
          "661435ad6f6b852d6f8ec6368d3ddeba31069cf692441ea94abb499700226dcc",
      },
    ]);

    const triggers = (
      db.prepare("SELECT trigger FROM snapshots ORDER BY id").all() as {
        trigger: string;
      }[]
    ).map((row) => row.trigger);
    expect(triggers).toEqual(["ingest", "ingest"]);

    const purposes = (
      db.prepare("SELECT purpose FROM llm_providers ORDER BY id").all() as {
        purpose: string;
      }[]
    ).map((row) => row.purpose);
    expect(purposes).toEqual(["attribution", "attribution", "clustering"]);

    const queueNames = (
      db.prepare("SELECT queue FROM queue_jobs ORDER BY id").all() as {
        queue: string;
      }[]
    ).map((row) => row.queue);
    expect(queueNames).toEqual(["case-enrich"]);

    const links = db
      .prepare("SELECT * FROM sister_links")
      .all() as { id: string; endpoint: string; config_json: string }[];
    expect(links).toHaveLength(1);
    expect(links[0]?.id).toBe("lnk_qj_t1");
    expect(links[0]?.endpoint).toBe("https://qj.example.com");
    expect(JSON.parse(links[0]!.config_json)).toEqual({
      project_id: "proj_01",
      default_max_score: 1.5,
    });

    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    for (const table of [
      "patrol_queries",
      "patrol_tasks",
      "patrol_runs",
      "patrol_hits",
      "regression_runs",
      "qj_integrations",
      "cases_legacy",
      "attributions_legacy",
      "snapshots_legacy",
      "case_events_legacy",
    ]) {
      expect(tables).not.toContain(table);
    }

    expect(() =>
      db
        .prepare(
          "INSERT INTO cases (id, tenant_id, query, source, status, severity) VALUES ('x','t1','q','manual','new','low')",
        )
        .run(),
    ).toThrow(/NOT NULL/);
  });

  it("degrades when no credential key is available", async () => {
    const { migrate } = await loadScripts();
    const db = new Database(":memory:");
    applyLegacyMigrations(db);
    legacySeed(db, migrate.encryptSecret);
    applyFile(db, "0008a_governance_cleanup.sql");
    const result = migrate.migrateQjIntegrations(db, {});
    expect(result.migrated).toBe(0);
    expect(result.failed).toBe(2);
  });
});
