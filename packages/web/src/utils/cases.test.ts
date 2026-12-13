import { describe, expect, it } from "vitest";
import {
  buildCaseCreateInput,
  buildCaseUpdateInput,
  detectImportFormat,
  hasEnrichmentSkip,
  isTransitionAllowed,
  MAX_IMPORT_BYTES,
  parseListInput,
  summarizeImport,
  validateImportFile,
} from "./cases";

describe("parseListInput", () => {
  it("accepts comma and pipe separated values", () => {
    expect(parseListInput("category_mismatch, price | brand_model_mismatch")).toEqual([
      "category_mismatch",
      "price",
      "brand_model_mismatch",
    ]);
  });

  it("drops empty values and duplicates", () => {
    expect(parseListInput(" zero_result, , zero_result, ")).toEqual([
      "zero_result",
    ]);
    expect(parseListInput("   ")).toEqual([]);
  });
});

describe("buildCaseCreateInput", () => {
  it("includes enriched fields only when they carry a value", () => {
    const input = buildCaseCreateInput({
      query: "  苹果16  ",
      severity: "high",
      title: " ",
      description: "首位是配件",
      variantKey: "treatment_a",
      affectedPv: 320,
      experimentId: "exp_101",
      symptomTags: "category_mismatch, brand_model_mismatch",
    });

    expect(input).toEqual({
      query: "苹果16",
      severity: "high",
      description: "首位是配件",
      variantKey: "treatment_a",
      affectedPv: 320,
      experimentId: "exp_101",
      symptomTags: ["category_mismatch", "brand_model_mismatch"],
    });
  });

  it("omits zero affected PV and empty tag lists", () => {
    const input = buildCaseCreateInput({
      query: "iphone16pro",
      severity: "medium",
      title: "",
      description: "",
      variantKey: "",
      affectedPv: 0,
      experimentId: "",
      symptomTags: "",
    });

    expect(input).toEqual({ query: "iphone16pro", severity: "medium" });
  });
});

describe("buildCaseUpdateInput", () => {
  it("keeps explicit nulls for unlinking but drops undefined fields", () => {
    expect(
      buildCaseUpdateInput({
        assigneeId: "usr_01",
        clusterId: null,
        linkedRulesetVersion: undefined,
        linkedExperimentId: "exp_101",
      }),
    ).toEqual({
      assigneeId: "usr_01",
      clusterId: null,
      linkedExperimentId: "exp_101",
    });
  });

  it("maps empty strings to null so the server clears the link", () => {
    expect(
      buildCaseUpdateInput({
        assigneeId: "",
        clusterId: " ",
        linkedRulesetVersion: "",
        linkedExperimentId: "",
      }),
    ).toEqual({
      assigneeId: null,
      clusterId: null,
      linkedRulesetVersion: null,
      linkedExperimentId: null,
    });
  });
});

describe("server-driven transitions", () => {
  it("only allows transitions returned by the server", () => {
    const allowed = ["triaged", "closed"];
    expect(isTransitionAllowed(allowed, "closed")).toBe(true);
    expect(isTransitionAllowed(allowed, "fixing")).toBe(false);
    expect(isTransitionAllowed(undefined, "triaged")).toBe(false);
  });
});

describe("import helpers", () => {
  it("detects CSV and JSONL formats from the file name", () => {
    expect(detectImportFormat("cases.csv")).toBe("csv");
    expect(detectImportFormat("CASES.CSV")).toBe("csv");
    expect(detectImportFormat("cases.jsonl")).toBe("jsonl");
    expect(detectImportFormat("cases.ndjson")).toBe("jsonl");
    expect(detectImportFormat("cases.xlsx")).toBeNull();
  });

  it("rejects files above the 5 MiB limit", () => {
    expect(validateImportFile(MAX_IMPORT_BYTES)).toBeNull();
    expect(validateImportFile(MAX_IMPORT_BYTES + 1)).toBe(
      "page.cases.import.errors.tooLarge",
    );
    expect(
      validateImportFile(MAX_IMPORT_BYTES, { rowCount: 5_001 }),
    ).toBe("page.cases.import.errors.tooManyRows");
  });

  it("summarises dry-run and commit results", () => {
    expect(
      summarizeImport({
        dry_run: true,
        total: 10,
        valid: 8,
        invalid: 2,
        created: 0,
        deduplicated: 0,
        issues: [{ line: 3, message: "query is required" }],
      }),
    ).toEqual({
      key: "page.cases.import.result.dryRun",
      params: { total: 10, valid: 8, invalid: 2 },
    });

    expect(
      summarizeImport({
        dry_run: false,
        total: 10,
        valid: 8,
        invalid: 2,
        created: 5,
        deduplicated: 3,
        issues: [],
      }),
    ).toEqual({
      key: "page.cases.import.result.committed",
      params: { created: 5, deduplicated: 3, invalid: 2 },
    });
  });
});

describe("hasEnrichmentSkip", () => {
  it("detects a skipped enrichment evidence event", () => {
    expect(
      hasEnrichmentSkip([
        {
          kind: "evidence",
          payload: { type: "enrichment_skipped", reason: "no_connector" },
        },
      ]),
    ).toBe(true);
    expect(
      hasEnrichmentSkip([
        { kind: "evidence", payload: { type: "ingest_merge" } },
      ]),
    ).toBe(false);
    expect(hasEnrichmentSkip([])).toBe(false);
  });
});
