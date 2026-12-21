#!/usr/bin/env node
// Applies remote D1 migrations in the documented three-phase governance order:
//   0008a (adds nullable query_hash + legacy tables)
//   -> remote query_hash backfill (+ legacy QJ link migration)
//   -> 0008b (rebuilds cases with query_hash NOT NULL, drops legacy tables)
//   0010 and any later migrations.
//
// Wrangler cannot stop between individual pending migrations, so phase one
// runs against a temporary config whose migrations_dir contains only the SQL
// files up to 0008a. The rest is applied with the normal repository config.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hashQuery } from "../../core/scripts/backfill-query-hash.mjs";
import {
  decryptSecret,
  encryptSecret,
} from "../../core/scripts/migrate-qj-integrations.mjs";

export const GAP_FIRST = "0008a_governance_cleanup.sql";
export const GAP_SECOND = "0008b_governance_constraints.sql";

const WORKER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DRIZZLE_DIR = resolve(WORKER_DIR, "../core/drizzle");
const SQL_BATCH_SIZE = 100;
const BACKFILL_BATCH_SIZE = 500;

export function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function selectStagedSqlFiles(files) {
  return files
    .filter((file) => file.endsWith(".sql") && file <= GAP_FIRST)
    .sort();
}

export function renderStagedConfig(configText, stagedDir) {
  const rendered = configText.replace(
    /migrations_dir\s*=\s*"[^"]*"/g,
    `migrations_dir = ${JSON.stringify(stagedDir)}`,
  );
  if (rendered === configText) {
    throw new Error("wrangler config does not declare migrations_dir");
  }
  return rendered;
}

export function buildHashUpdateStatements(rows) {
  return rows.map(
    (row) =>
      `UPDATE cases SET query_hash = ${sqlLiteral(hashQuery(row.query))} ` +
      `WHERE id = ${sqlLiteral(row.id)} ` +
      "AND (query_hash IS NULL OR trim(query_hash) = '');",
  );
}

export function buildLegacyQjStatements(rows, credentialKey) {
  const statements = [];
  const result = { migrated: 0, skipped: 0, failed: 0 };
  for (const row of rows) {
    try {
      const config = JSON.parse(decryptSecret(row.config, credentialKey));
      if (
        typeof config.baseUrl !== "string" ||
        typeof config.projectId !== "string" ||
        typeof config.token !== "string"
      ) {
        result.skipped += 1;
        continue;
      }
      const id = `lnk_qj_${row.tenant_id}`;
      statements.push(
        "INSERT OR IGNORE INTO sister_links " +
          "(id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled) VALUES (" +
          [
            sqlLiteral(id),
            sqlLiteral(row.tenant_id),
            sqlLiteral("queryjudge"),
            sqlLiteral("QueryJudge"),
            sqlLiteral(config.baseUrl),
            sqlLiteral(encryptSecret(config.token, credentialKey)),
            sqlLiteral(
              JSON.stringify({
                project_id: config.projectId,
                default_max_score: 1.5,
              }),
            ),
            "1",
          ].join(", ") +
          ");",
      );
      result.migrated += 1;
    } catch {
      result.failed += 1;
    }
  }
  return { statements, result };
}

function defaultRunWrangler(args) {
  return spawnSync("pnpm", ["exec", "wrangler", ...args], {
    cwd: WORKER_DIR,
    encoding: "utf8",
    env: process.env,
  });
}

function parseCli(argv) {
  const options = { binding: "DB", env: undefined, config: "wrangler.toml" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--binding") options.binding = argv[++i];
    else if (arg.startsWith("--binding=")) {
      options.binding = arg.slice("--binding=".length);
    } else if (arg === "--env") options.env = argv[++i];
    else if (arg.startsWith("--env=")) {
      options.env = arg.slice("--env=".length);
    } else if (arg === "--config") options.config = argv[++i];
    else if (arg.startsWith("--config=")) {
      options.config = arg.slice("--config=".length);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function runWrangler(ctx, args) {
  const result = ctx.runWrangler(args);
  if (result.status !== 0) {
    throw new Error(
      `wrangler ${args.join(" ")} failed (${result.status})\n` +
        `${result.stdout ?? ""}${result.stderr ?? ""}`,
    );
  }
  return result;
}

function queryD1(ctx, sql) {
  const result = runWrangler(ctx, [
    "d1",
    "execute",
    ctx.binding,
    "--remote",
    ...ctx.envArgs,
    "--config",
    ctx.configPath,
    "--json",
    "--command",
    sql,
  ]);
  const stdout = result.stdout ?? "";
  const start = stdout.indexOf("[");
  const parsed = JSON.parse(start >= 0 ? stdout.slice(start) : stdout);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (first?.success !== true) {
    throw new Error(`D1 query failed: ${sql}`);
  }
  return first.results ?? [];
}

function tableExists(ctx, name) {
  const rows = queryD1(
    ctx,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${sqlLiteral(name)};`,
  );
  return rows.length > 0;
}

function getAppliedMigrations(ctx) {
  if (!tableExists(ctx, "d1_migrations")) return [];
  return queryD1(ctx, "SELECT name FROM d1_migrations ORDER BY id;").map(
    (row) => row.name,
  );
}

function applyMigrations(ctx, configPath, label) {
  ctx.log(`==> Applying D1 migrations (${label})`);
  runWrangler(ctx, [
    "d1",
    "migrations",
    "apply",
    ctx.binding,
    "--remote",
    ...ctx.envArgs,
    "--config",
    configPath,
    "--force",
  ]);
}

function executeSqlFile(ctx, statements, label) {
  if (statements.length === 0) return;
  const dir = mkdtempSync(join(tmpdir(), "caseloop-d1-sql-"));
  try {
    for (let i = 0; i < statements.length; i += SQL_BATCH_SIZE) {
      const file = join(dir, `${label}-${i / SQL_BATCH_SIZE}.sql`);
      writeFileSync(file, `${statements.slice(i, i + SQL_BATCH_SIZE).join("\n")}\n`);
      runWrangler(ctx, [
        "d1",
        "execute",
        ctx.binding,
        "--remote",
        ...ctx.envArgs,
        "--config",
        ctx.configPath,
        "--yes",
        "--file",
        file,
      ]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function applyThroughGapFirst(ctx, allFiles) {
  const stagedDir = mkdtempSync(join(tmpdir(), "caseloop-d1-drizzle-"));
  const tempConfig = join(
    ctx.workerDir,
    `.wrangler-phase1-${process.pid}-${Date.now()}.toml`,
  );
  try {
    for (const file of selectStagedSqlFiles(allFiles)) {
      copyFileSync(join(ctx.drizzleDir, file), join(stagedDir, file));
    }
    const original = readFileSync(ctx.configPath, "utf8");
    writeFileSync(
      tempConfig,
      renderStagedConfig(original, stagedDir),
    );
    applyMigrations(ctx, tempConfig, `phase 1 through ${GAP_FIRST}`);
  } finally {
    rmSync(tempConfig, { force: true });
    rmSync(stagedDir, { recursive: true, force: true });
  }
}

function backfillQueryHash(ctx) {
  let updated = 0;
  for (;;) {
    const rows = queryD1(
      ctx,
      "SELECT id, query FROM cases " +
        "WHERE (query_hash IS NULL OR trim(query_hash) = '') " +
        `ORDER BY id LIMIT ${BACKFILL_BATCH_SIZE};`,
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      if (typeof row.id !== "string" || typeof row.query !== "string") {
        throw new Error("cases row is missing a string id/query during backfill");
      }
    }
    executeSqlFile(
      ctx,
      buildHashUpdateStatements(rows),
      "backfill-query-hash",
    );
    updated += rows.length;
    if (rows.length < BACKFILL_BATCH_SIZE) break;
  }
  ctx.log(`==> Backfilled query_hash for ${updated} case(s)`);
  return updated;
}

function migrateLegacyQj(ctx) {
  if (!tableExists(ctx, "qj_integrations")) return;
  const rows = queryD1(ctx, "SELECT tenant_id, config FROM qj_integrations;");
  if (rows.length === 0) return;
  const { statements, result } = buildLegacyQjStatements(
    rows,
    ctx.credentialKey,
  );
  executeSqlFile(ctx, statements, "migrate-qj-integrations");
  ctx.log(
    `==> Legacy QueryJudge links: migrated=${result.migrated} skipped=${result.skipped} failed=${result.failed}`,
  );
}

export function migrateD1(options = {}) {
  const workerDir = options.workerDir ?? WORKER_DIR;
  const ctx = {
    binding: options.binding ?? "DB",
    envArgs: options.env ? ["--env", options.env] : [],
    configPath: resolve(workerDir, options.config ?? "wrangler.toml"),
    workerDir,
    drizzleDir: options.drizzleDir ?? DRIZZLE_DIR,
    credentialKey: options.credentialKey ?? process.env.CREDENTIAL_KEY,
    runWrangler: options.runWrangler ?? defaultRunWrangler,
    log: options.log ?? console.log,
  };
  const allFiles = readdirSync(ctx.drizzleDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const applied = new Set(getAppliedMigrations(ctx));
  const gapPending =
    allFiles.includes(GAP_FIRST) &&
    allFiles.includes(GAP_SECOND) &&
    !applied.has(GAP_SECOND);

  if (!gapPending) {
    applyMigrations(ctx, ctx.configPath, "pending");
    return;
  }

  if (!applied.has(GAP_FIRST)) {
    applyThroughGapFirst(ctx, allFiles);
  }
  backfillQueryHash(ctx);
  migrateLegacyQj(ctx);
  applyMigrations(ctx, ctx.configPath, "remaining");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    migrateD1(parseCli(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
