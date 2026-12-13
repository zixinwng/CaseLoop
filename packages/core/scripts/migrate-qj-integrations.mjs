#!/usr/bin/env node
// Migrates the legacy single-row `qj_integrations` config into unified
// `sister_links(type='queryjudge')` rows. Run between 0008a and 0008b:
//   CREDENTIAL_KEY=<hex|base64> node migrate-qj-integrations.mjs --db <path>
//
// Degradation: a missing/invalid key, corrupt ciphertext or malformed JSON
// skips that tenant and reports it; the rest still migrate.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PREFIX = "enc:v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DEFAULT_MAX_SCORE = 1.5;

function keyBytes(raw) {
  if (typeof raw !== "string") throw new Error("missing credential key");
  const value = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, "hex");
  if (/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    const bytes = Buffer.from(value, "base64");
    if (bytes.length === 32) return bytes;
  }
  throw new Error("invalid credential key");
}

export function encryptSecret(plaintext, credentialKey) {
  const key = keyBytes(credentialKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `${PREFIX}${iv.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function decryptSecret(stored, credentialKey) {
  const key = keyBytes(credentialKey);
  if (typeof stored !== "string" || !stored.startsWith(PREFIX)) {
    throw new Error("invalid credential format");
  }
  const body = stored.slice(PREFIX.length);
  const separator = body.indexOf(":");
  if (separator === -1) throw new Error("invalid credential format");
  const iv = Buffer.from(body.slice(0, separator), "base64");
  const payload = Buffer.from(body.slice(separator + 1), "base64");
  if (iv.length !== IV_BYTES || payload.length < TAG_BYTES) {
    throw new Error("invalid credential format");
  }
  const ciphertext = payload.subarray(0, payload.length - TAG_BYTES);
  const tag = payload.subarray(payload.length - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    "utf8",
  );
}

function hasTable(db, name) {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return row !== undefined;
}

export function migrateQjIntegrations(db, options = {}) {
  const result = { migrated: 0, skipped: 0, failed: 0 };
  if (!hasTable(db, "qj_integrations") || !hasTable(db, "sister_links")) {
    return result;
  }

  const rows = db.prepare("SELECT tenant_id, config FROM qj_integrations").all();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO sister_links
       (id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled)
     VALUES (?, ?, 'queryjudge', 'QueryJudge', ?, ?, ?, 1)`,
  );

  for (const row of rows) {
    try {
      const config = JSON.parse(
        decryptSecret(row.config, options.credentialKey),
      );
      if (
        typeof config.baseUrl !== "string" ||
        typeof config.projectId !== "string" ||
        typeof config.token !== "string"
      ) {
        result.skipped += 1;
        continue;
      }
      const info = insert.run(
        `lnk_qj_${row.tenant_id}`,
        row.tenant_id,
        config.baseUrl,
        encryptSecret(config.token, options.credentialKey),
        JSON.stringify({
          project_id: config.projectId,
          default_max_score: DEFAULT_MAX_SCORE,
        }),
      );
      if (info.changes > 0) result.migrated += 1;
      else result.skipped += 1;
    } catch {
      // Fail closed per tenant: never write a partially decrypted credential.
      result.failed += 1;
    }
  }
  return result;
}

function parseArgs(argv) {
  const args = { db: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") args.db = argv[++i];
    else if (arg.startsWith("--db=")) args.db = arg.slice("--db=".length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.db === undefined) {
    console.error("usage: CREDENTIAL_KEY=... node migrate-qj-integrations.mjs --db <sqlite-path>");
    process.exitCode = 2;
    return;
  }
  const Database = require("better-sqlite3");
  const db = new Database(args.db);
  try {
    const result = migrateQjIntegrations(db, {
      credentialKey: process.env.CREDENTIAL_KEY,
    });
    console.log(
      `migrated=${result.migrated} skipped=${result.skipped} failed=${result.failed}`,
    );
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
