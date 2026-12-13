import { beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../src/actions/types";
import { createTestDatabase, type TestDatabase } from "./support/sqlite";
import { cases, problemClusters, webhookDeliveries } from "../src/db/schema";
import { importCases } from "../src/ingest/import";

const tenantId = "tenant-import";

function actor(): Actor {
  return {
    type: "user",
    userId: "user-import",
    tenantId,
    role: "member",
    authMethod: "session",
    scopes: ["*"],
  };
}

let testDb: TestDatabase;

function deps() {
  return { db: testDb.db, services: {} };
}

beforeEach(() => {
  testDb = createTestDatabase();
});

describe("CSV / JSONL import", () => {
  it("parses BOM, CRLF, quoted commas and newlines", async () => {
    const content =
      "\uFEFFquery,signal_type,severity,affected_pv,symptom_tags,reasons,experiment_id,variant_key\r\n" +
      '"iphone, 16",zero_result,high,10,"category_mismatch|brand_model_mismatch",首位返回配件,exp_1,treatment_a\r\n' +
      '"multi\nline",low_relevance,medium,5,category_mismatch,理由,,\r\n';

    const result = await importCases(deps(), actor(), {
      format: "csv",
      content,
      dry_run: true,
    });
    expect(result).toMatchObject({
      dry_run: true,
      total: 2,
      valid: 2,
      invalid: 0,
      created: 0,
      deduplicated: 0,
    });
    expect(result.preview?.[0]).toMatchObject({
      query: "iphone, 16",
      signal_type: "zero_result",
      affected_pv: 10,
      symptom_tags: ["category_mismatch", "brand_model_mismatch"],
    });
    expect(await testDb.db.select().from(cases)).toHaveLength(0);
  });

  it("commits valid CSV rows with source csv_import and cluster ids", async () => {
    const content =
      "query,affected_pv,symptom_tags\n" +
      "alpha one,7,a|b\n" +
      "beta two,3,c\n";

    const result = await importCases(deps(), actor(), {
      format: "csv",
      content,
      dry_run: false,
    });
    expect(result).toMatchObject({
      dry_run: false,
      total: 2,
      valid: 2,
      created: 2,
      deduplicated: 0,
    });
    expect(result.cluster_ids.length).toBe(2);

    const rows = await testDb.db.select().from(cases);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.source === "csv_import")).toBe(true);
    expect(rows.find((row) => row.query === "alpha one")?.affectedPv).toBe(7);
    expect(await testDb.db.select().from(problemClusters)).toHaveLength(2);
  });

  it("skips invalid rows only when skip_invalid is set", async () => {
    const content = "query,severity\ngood,high\n,high\nbad,urgent\n";

    const skipped = await importCases(deps(), actor(), {
      format: "csv",
      content,
      dry_run: false,
      skip_invalid: true,
    });
    expect(skipped).toMatchObject({
      total: 3,
      valid: 1,
      invalid: 2,
      created: 1,
    });
    expect(skipped.issues.map((issue) => issue.line)).toEqual([3, 4]);

    await expect(
      importCases(deps(), actor(), {
        format: "csv",
        content,
        dry_run: false,
      }),
    ).rejects.toMatchObject({ status: 422, code: "invalid_params" });
  });

  it("parses JSONL and rejects malformed lines with line numbers", async () => {
    const content = [
      JSON.stringify({ query: "jsonl one", affected_pv: 5, symptom_tags: ["a"] }),
      JSON.stringify({ query: "jsonl two" }),
      "{not json",
    ].join("\n");

    const dry = await importCases(deps(), actor(), {
      format: "jsonl",
      content,
      dry_run: true,
    });
    expect(dry).toMatchObject({ total: 3, valid: 2, invalid: 1 });
    expect(dry.issues[0]).toMatchObject({ line: 3 });

    const committed = await importCases(deps(), actor(), {
      format: "jsonl",
      content,
      dry_run: false,
      skip_invalid: true,
    });
    expect(committed).toMatchObject({ created: 2, invalid: 1 });
  });

  it("rejects content over 5 MiB or 5000 rows", async () => {
    const huge = `query\n${"a".repeat(5 * 1024 * 1024)}`;
    await expect(
      importCases(deps(), actor(), { format: "csv", content: huge }),
    ).rejects.toMatchObject({ status: 413, code: "batch_too_large" });

    const manyRows = `query\n${Array.from(
      { length: 5_001 },
      (_, index) => `q${index}`,
    ).join("\n")}`;
    await expect(
      importCases(deps(), actor(), { format: "csv", content: manyRows }),
    ).rejects.toMatchObject({ status: 413, code: "batch_too_large" });
  });

  it("is idempotent per import batch", async () => {
    const content = "query,affected_pv\nidem one,11\nidem two,22\n";
    const first = await importCases(deps(), actor(), {
      format: "csv",
      content,
      import_batch_id: "imp_1",
    });
    expect(first.created).toBe(2);

    const replay = await importCases(deps(), actor(), {
      format: "csv",
      content,
      import_batch_id: "imp_1",
    });
    expect(replay).toMatchObject({ created: 0, deduplicated: 2 });
    expect(await testDb.db.select().from(cases)).toHaveLength(2);
    expect(await testDb.db.select().from(webhookDeliveries)).toHaveLength(2);
  });
});
