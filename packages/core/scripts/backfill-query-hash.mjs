#!/usr/bin/env node
// Backfills `cases.query_hash` using the CONTRACTS.md §1 / design D2 algorithm.
//
// Idempotent: only rows whose query_hash is NULL or empty are processed, in
// batches of 500. Run between migration 0008a and 0008b:
//   node packages/core/scripts/backfill-query-hash.mjs --db <path>
//   node packages/core/scripts/backfill-query-hash.mjs --db <path> --dry-run
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const BATCH_SIZE = 500;

/** NFKC → trim → collapse whitespace → lowercase. */
export function normalizeQuery(raw) {
  return raw.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

/** sha256(normalised query) as 64 lowercase hex characters. */
export function hashQuery(raw) {
  return createHash("sha256")
    .update(Buffer.from(normalizeQuery(raw), "utf8"))
    .digest("hex");
}

/**
 * Processes one batch. Returns { scanned, updated }.
 * `dryRun` computes hashes but never writes.
 */
export function backfillQueryHash(db, options = {}) {
  const batchSize = options.batchSize ?? BATCH_SIZE;
  const dryRun = options.dryRun === true;
  const select = db.prepare(
    `SELECT id, query FROM cases
     WHERE (query_hash IS NULL OR trim(query_hash) = '') AND id > ?
     ORDER BY id ASC LIMIT ?`,
  );
  const update = db.prepare(
    "UPDATE cases SET query_hash = ? WHERE id = ? AND (query_hash IS NULL OR trim(query_hash) = '')",
  );

  let scanned = 0;
  let updated = 0;
  let cursor = "";
  for (;;) {
    const rows = select.all(cursor, batchSize);
    if (rows.length === 0) break;
    scanned += rows.length;
    cursor = rows[rows.length - 1].id;
    if (!dryRun) {
      const write = db.transaction((batch) => {
        for (const row of batch) {
          update.run(hashQuery(row.query), row.id);
        }
      });
      write(rows);
    }
    updated += rows.length;
    if (rows.length < batchSize) break;
  }
  return { scanned, updated };
}

function parseArgs(argv) {
  const args = { dryRun: false, db: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--db") args.db = argv[++i];
    else if (arg.startsWith("--db=")) args.db = arg.slice("--db=".length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.db === undefined) {
    console.error("usage: node backfill-query-hash.mjs --db <sqlite-path> [--dry-run]");
    process.exitCode = 2;
    return;
  }
  const Database = require("better-sqlite3");
  const db = new Database(args.db);
  try {
    const result = backfillQueryHash(db, { dryRun: args.dryRun });
    console.log(
      `${args.dryRun ? "[dry-run] " : ""}scanned=${result.scanned} updated=${result.updated}`,
    );
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
