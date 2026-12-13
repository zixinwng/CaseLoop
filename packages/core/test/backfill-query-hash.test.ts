import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

type BackfillModule = {
  normalizeQuery: (raw: string) => string;
  hashQuery: (raw: string) => string;
  backfillQueryHash: (
    db: Database.Database,
    options?: { batchSize?: number; dryRun?: boolean },
  ) => { scanned: number; updated: number };
};

async function load(): Promise<BackfillModule> {
  // @ts-expect-error -- migration tooling is plain ESM without declarations.
  return (await import("../scripts/backfill-query-hash.mjs")) as BackfillModule;
}

const VECTORS: [string, string, string][] = [
  ["  iPhone 16  Pro  ", "iphone 16 pro", "db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307"],
  ["苹果　16　Pro", "苹果 16 pro", "661435ad6f6b852d6f8ec6368d3ddeba31069cf692441ea94abb499700226dcc"],
  ["  ＡＢＣ  ", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ["iphone16pro", "iphone16pro", "e8691a224ac772ab3e7359c254b36c7a656f46ddde0396f4d4efba22940af238"],
];

describe("backfill-query-hash", () => {
  it("matches the shared D2 vectors", async () => {
    const mod = await load();
    for (const [input, normalized, hash] of VECTORS) {
      expect(mod.normalizeQuery(input)).toBe(normalized);
      expect(mod.hashQuery(input)).toBe(hash);
    }
  });

  it("is idempotent, batched and supports dry-run", async () => {
    const mod = await load();
    const db = new Database(":memory:");
    db.exec("CREATE TABLE cases (id text PRIMARY KEY, query text, query_hash text)");
    db.exec(`
      INSERT INTO cases VALUES
        ('c1', '  iPhone 16  Pro  ', NULL),
        ('c2', '苹果　16　Pro', ''),
        ('c3', 'already', '${"a".repeat(64)}')
    `);

    const dry = mod.backfillQueryHash(db, { dryRun: true, batchSize: 1 });
    expect(dry.updated).toBe(2);
    expect(
      db.prepare("SELECT count(*) AS n FROM cases WHERE query_hash IS NULL OR trim(query_hash) = ''").get(),
    ).toEqual({ n: 2 });

    const first = mod.backfillQueryHash(db, { batchSize: 1 });
    expect(first.updated).toBe(2);
    expect(
      (db.prepare("SELECT query_hash FROM cases WHERE id = 'c1'").get() as { query_hash: string })
        .query_hash,
    ).toBe(VECTORS[0]![2]);

    const second = mod.backfillQueryHash(db);
    expect(second).toEqual({ scanned: 0, updated: 0 });
  });
});
