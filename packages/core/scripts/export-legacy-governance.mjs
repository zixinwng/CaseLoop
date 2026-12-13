#!/usr/bin/env node
// Read-only export of legacy patrol/regression data before 0008b drops the
// tables. Writes JSON (default) or CSV per table. Never mutates the database.
//   node export-legacy-governance.mjs --db <path> [--out <dir>] [--format json|csv]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const LEGACY_TABLES = [
  "patrol_queries",
  "patrol_tasks",
  "patrol_runs",
  "patrol_hits",
  "regression_runs",
];

function hasTable(db, name) {
  return (
    db
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) !== undefined
  );
}

export function readLegacyGovernance(db) {
  const data = {};
  for (const table of LEGACY_TABLES) {
    data[table] = hasTable(db, table)
      ? db.prepare(`SELECT * FROM ${table}`).all()
      : [];
  }
  return data;
}

function toCsv(rows) {
  if (rows.length === 0) return "";
  const columns = Object.keys(rows[0]);
  const escape = (value) => {
    if (value === null || value === undefined) return "";
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => escape(row[column])).join(",")),
  ].join("\n");
}

export function exportLegacyGovernance(db, { outDir, format = "json" } = {}) {
  const data = readLegacyGovernance(db);
  const written = [];
  if (outDir !== undefined) {
    mkdirSync(outDir, { recursive: true });
    for (const [table, rows] of Object.entries(data)) {
      const path = join(outDir, `${table}.${format}`);
      writeFileSync(
        path,
        format === "csv" ? toCsv(rows) : JSON.stringify(rows, null, 2),
      );
      written.push(path);
    }
  }
  return { data, written };
}

function parseArgs(argv) {
  const args = { db: undefined, out: undefined, format: "json" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") args.db = argv[++i];
    else if (arg.startsWith("--db=")) args.db = arg.slice("--db=".length);
    else if (arg === "--out") args.out = argv[++i];
    else if (arg.startsWith("--out=")) args.out = arg.slice("--out=".length);
    else if (arg === "--format") args.format = argv[++i];
    else if (arg.startsWith("--format=")) args.format = arg.slice("--format=".length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.db === undefined) {
    console.error("usage: node export-legacy-governance.mjs --db <sqlite-path> [--out <dir>] [--format json|csv]");
    process.exitCode = 2;
    return;
  }
  const Database = require("better-sqlite3");
  const db = new Database(args.db, { readonly: true });
  try {
    const { data, written } = exportLegacyGovernance(db, {
      outDir: args.out,
      format: args.format === "csv" ? "csv" : "json",
    });
    if (written.length > 0) {
      console.log(`wrote ${written.length} files to ${args.out}`);
    } else {
      console.log(JSON.stringify(data, null, 2));
    }
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
