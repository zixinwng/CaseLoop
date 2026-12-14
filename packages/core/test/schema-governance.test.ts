import { describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import { createTestDatabase } from "./support/sqlite";
import { cases, LLM_PURPOSES, CASE_SOURCES, CASE_STATUSES } from "../src/db/schema";
import {
  allowedTransitions,
  TRANSITIONS,
} from "../src/domain/case-machine";
import { SNAPSHOT_TRIGGERS } from "../src/domain/capture";

const REMOVED_TABLES = [
  "patrol_queries",
  "patrol_tasks",
  "patrol_runs",
  "patrol_hits",
  "regression_runs",
  "qj_integrations",
];
const NEW_TABLES = [
  "problem_clusters",
  "webhook_deliveries",
  "sister_links",
  "cluster_handoffs",
];

function tableNames(sqlite: Database.Database): string[] {
  return sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => (row as { name: string }).name);
}

describe("governance schema", () => {
  it("removes the patrol/regression tables and adds governance tables", () => {
    const { sqlite } = createTestDatabase();
    const names = tableNames(sqlite);
    for (const table of REMOVED_TABLES) {
      expect(names).not.toContain(table);
    }
    for (const table of NEW_TABLES) {
      expect(names).toContain(table);
    }
  });

  it("stores the v2 case aggregation columns", () => {
    const { sqlite } = createTestDatabase();
    const columns = (
      sqlite.pragma("table_info('cases')") as { name: string; notnull: number }[]
    );
    const byName = new Map(columns.map((column) => [column.name, column]));
    for (const column of [
      "query_hash",
      "signal_type",
      "affected_pv",
      "occurrence_count",
      "symptom_tags_json",
      "reasons_json",
      "cluster_id",
      "source_round_id",
      "experiment_id",
      "linked_ruleset_version",
      "linked_experiment_id",
    ]) {
      expect(byName.has(column), column).toBe(true);
    }
    expect(byName.get("query_hash")?.notnull).toBe(1);

    const clusterColumns = (
      sqlite.pragma("table_info('problem_clusters')") as { name: string }[]
    ).map((column) => column.name);
    expect(clusterColumns).toContain("recommendation");
    expect(clusterColumns).toContain("suggested_merge_cluster_ids_json");

    const handoffColumns = (
      sqlite.pragma("table_info('cluster_handoffs')") as { name: string }[]
    ).map((column) => column.name);
    for (const column of [
      "tenant_id",
      "cluster_id",
      "idempotency_key",
      "delivery_id",
      "status",
      "request_hash",
    ]) {
      expect(handoffColumns).toContain(column);
    }

    const indexCount = (table: string) =>
      (sqlite.pragma(`index_list('${table}')`) as unknown[]).length;
    expect(indexCount("cases")).toBeGreaterThanOrEqual(8);
    expect(indexCount("problem_clusters")).toBeGreaterThanOrEqual(5);
    expect(indexCount("cluster_handoffs")).toBeGreaterThanOrEqual(3);
  });

  it("collapses the source, status, snapshot-trigger and LLM-purpose enums", () => {
    expect(CASE_SOURCES).toEqual([
      "manual",
      "queryjudge",
      "online_signal",
      "feedback",
      "csv_import",
    ]);
    expect(CASE_STATUSES).toEqual([
      "new",
      "triaged",
      "attributed",
      "fixing",
      "verified",
      "closed",
      "reopened",
    ]);
    expect(SNAPSHOT_TRIGGERS).toEqual(["enrichment", "manual", "ingest"]);
    expect(LLM_PURPOSES).toEqual(["attribution", "embedding", "clustering"]);
  });

  it("moves fixing to verified and drops the regression state", () => {
    expect(TRANSITIONS.fixing).toEqual(["verified"]);
    expect(TRANSITIONS.verified).toEqual(["closed"]);
    expect(allowedTransitions("attributed")).toEqual(["fixing", "triaged"]);
    expect(Object.keys(TRANSITIONS)).not.toContain("pending_regression");
  });

  it("requires query_hash on insert", async () => {
    const { db } = createTestDatabase();
    await expect(
      db
        .insert(cases)
        .values({
          id: "case-no-hash",
          tenantId: "t1",
          query: "iphone",
          source: "manual",
        } as never),
    ).rejects.toThrow();
  });
});
