import { z } from "zod";
import { ActionError, type Actor } from "../actions/types";
import type { Database } from "../db/database";
import type { ActionServices } from "../runtime/services";
import {
  ingestBadcases,
  ingestItemSchema,
  INGEST_LIMITS,
  type IngestBatchResult,
  type IngestItemInput,
} from "./core";

/**
 * CSV / JSONL import (design D9 + CONTRACTS §3.2). Parsing is dependency-free:
 * RFC 4180-style quoting with BOM, CRLF and embedded newlines, plus the
 * `symptom_tags` / `reasons` `|`-separated form.
 */

export const IMPORT_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxRows: 5_000,
} as const;

export const importInputSchema = z.object({
  format: z.enum(["csv", "jsonl"]),
  content: z.string().min(1),
  dry_run: z.boolean().default(false),
  skip_invalid: z.boolean().default(false),
  import_batch_id: z.string().trim().min(1).max(200).optional(),
});

export type ImportInput = z.input<typeof importInputSchema>;

export interface ImportIssue {
  line: number;
  message: string;
  field?: string;
}

export interface ImportResult {
  dry_run: boolean;
  total: number;
  valid: number;
  invalid: number;
  created: number;
  deduplicated: number;
  /** Optional additive field: closed cases reopened as recurrences. */
  reopened?: number;
  issues: ImportIssue[];
  cluster_ids: string[];
  batch_id: string;
  preview?: Record<string, unknown>[];
  duplicate?: boolean;
}

export interface ImportDeps {
  db: Database;
  services: ActionServices;
  fetchFn?: typeof fetch;
}

interface CsvRow {
  values: string[];
  line: number;
}

/** Minimal RFC 4180 parser that tracks the physical start line of each row. */
export function parseCsv(content: string): CsvRow[] {
  const text = content.replace(/^\uFEFF/u, "");
  const rows: CsvRow[] = [];
  let values: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;
  let index = 0;

  const endRow = (): void => {
    values.push(field);
    rows.push({ values, line: rowStartLine });
    values = [];
    field = "";
  };

  while (index < text.length) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      if (char === "\n") line += 1;
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      values.push(field);
      field = "";
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      endRow();
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      line += 1;
      rowStartLine = line;
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }

  if (field !== "" || values.length > 0) endRow();
  return rows;
}

function isBlankRow(row: CsvRow): boolean {
  return row.values.length === 1 && row.values[0]!.trim() === "";
}

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

function parseListCell(
  value: string | undefined,
  line: number,
  field: string,
): string[] {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        Array.isArray(parsed) &&
        parsed.every((item) => typeof item === "string")
      ) {
        return parsed;
      }
    } catch {
      // Falls through to the line issue below.
    }
    throw new ActionError(422, "invalid_params", [
      {
        line,
        field,
        message: `${field} must be a JSON string array or a |-separated list`,
      },
    ]);
  }
  return trimmed
    .split("|")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

const OPTIONAL_FIELDS = [
  "signal_type",
  "severity",
  "title",
  "description",
  "experiment_id",
  "variant_key",
  "ruleset_version",
  "round_id",
] as const;

function csvRowToItem(
  header: string[],
  row: CsvRow,
): { item?: IngestItemInput; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  const cell = (name: string): string | undefined => {
    const column = header.indexOf(name);
    return column === -1 ? undefined : row.values[column];
  };

  const query = cell("query");
  const candidate: Record<string, unknown> = {
    query: query ?? "",
    source: "csv_import",
  };

  for (const field of OPTIONAL_FIELDS) {
    const value = optional(cell(field));
    if (value !== undefined) candidate[field] = value;
  }

  const affectedPv = optional(cell("affected_pv"));
  if (affectedPv !== undefined) {
    const parsed = Number(affectedPv);
    if (!Number.isInteger(parsed) || parsed < 0) {
      issues.push({
        line: row.line,
        field: "affected_pv",
        message: "affected_pv must be a non-negative integer",
      });
    } else {
      candidate.affected_pv = parsed;
    }
  }

  for (const field of ["symptom_tags", "reasons"] as const) {
    try {
      const values = parseListCell(cell(field), row.line, field);
      if (values.length > 0) candidate[field] = values;
    } catch (error) {
      if (error instanceof ActionError) {
        issues.push(...(error.issues as ImportIssue[]));
      } else {
        throw error;
      }
    }
  }

  const parsed = ingestItemSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        line: row.line,
        ...(issue.path.length === 0
          ? {}
          : { field: issue.path.map(String).join(".") }),
        message: issue.message,
      });
    }
  }

  return issues.length === 0 && parsed.success
    ? { item: parsed.data, issues }
    : { issues };
}

interface ParsedImport {
  items: { line: number; item: IngestItemInput }[];
  issues: ImportIssue[];
  total: number;
  invalid: number;
}

function parseCsvImport(content: string): ParsedImport {
  const rows = parseCsv(content).filter((row) => !isBlankRow(row));
  const [headerRow, ...dataRows] = rows;
  if (headerRow === undefined) {
    throw new ActionError(422, "invalid_params", [
      { line: 1, message: "CSV header is required" },
    ]);
  }
  const header = headerRow.values.map((value) => value.trim().toLowerCase());
  if (!header.includes("query")) {
    throw new ActionError(422, "invalid_params", [
      { line: 1, field: "query", message: "CSV header must include query" },
    ]);
  }
  if (dataRows.length > IMPORT_LIMITS.maxRows) {
    throw new ActionError(413, "batch_too_large");
  }

  const items: ParsedImport["items"] = [];
  const issues: ImportIssue[] = [];
  let invalid = 0;
  for (const row of dataRows) {
    const result = csvRowToItem(header, row);
    if (result.item !== undefined) {
      items.push({ line: row.line, item: result.item });
    } else {
      invalid += 1;
      issues.push(...result.issues);
    }
  }
  return { items, issues, total: dataRows.length, invalid };
}

function parseJsonlImport(content: string): ParsedImport {
  const lines = content.replace(/^\uFEFF/u, "").split("\n");
  if (lines.length > IMPORT_LIMITS.maxRows) {
    throw new ActionError(413, "batch_too_large");
  }

  const items: ParsedImport["items"] = [];
  const issues: ImportIssue[] = [];
  let invalid = 0;
  let total = 0;

  for (const [index, rawLine] of lines.entries()) {
    const line = index + 1;
    if (rawLine.trim() === "") continue;
    total += 1;

    let value: unknown;
    try {
      value = JSON.parse(rawLine);
    } catch {
      invalid += 1;
      issues.push({ line, message: "line is not valid JSON" });
      continue;
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      invalid += 1;
      issues.push({ line, message: "JSONL line must be an object" });
      continue;
    }

    const parsed = ingestItemSchema.safeParse({
      ...(value as Record<string, unknown>),
      source: "csv_import",
    });
    if (!parsed.success) {
      invalid += 1;
      for (const issue of parsed.error.issues) {
        issues.push({
          line,
          ...(issue.path.length === 0
            ? {}
            : { field: issue.path.map(String).join(".") }),
          message: issue.message,
        });
      }
      continue;
    }
    items.push({ line, item: parsed.data });
  }

  return { items, issues, total, invalid };
}

function previewItem(item: IngestItemInput): Record<string, unknown> {
  return {
    query: item.query,
    ...(item.signal_type === undefined ? {} : { signal_type: item.signal_type }),
    ...(item.severity === undefined ? {} : { severity: item.severity }),
    ...(item.affected_pv === undefined
      ? {}
      : { affected_pv: item.affected_pv }),
    ...(item.symptom_tags === undefined
      ? {}
      : { symptom_tags: item.symptom_tags }),
    ...(item.reasons === undefined ? {} : { reasons: item.reasons }),
  };
}

function assertWithinLimits(content: string): void {
  const bytes = new TextEncoder().encode(content).length;
  if (bytes > IMPORT_LIMITS.maxBytes) {
    throw new ActionError(413, "batch_too_large");
  }
}

/**
 * Parse, validate and (unless `dry_run`) commit an import. Item-level
 * idempotency reuses the ingest ledger keyed by batch id + query hash.
 */
export async function importCases(
  deps: ImportDeps,
  actor: Actor,
  input: ImportInput,
): Promise<ImportResult> {
  assertWithinLimits(input.content);
  const parsed =
    input.format === "csv"
      ? parseCsvImport(input.content)
      : parseJsonlImport(input.content);

  const batchId =
    input.import_batch_id ??
    `imp_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
  const dryRun = input.dry_run ?? false;
  const skipInvalid = input.skip_invalid ?? false;

  if (dryRun) {
    return {
      dry_run: true,
      total: parsed.total,
      valid: parsed.items.length,
      invalid: parsed.invalid,
      created: 0,
      deduplicated: 0,
      issues: parsed.issues,
      cluster_ids: [],
      batch_id: batchId,
      preview: parsed.items
        .slice(0, 5)
        .map(({ item }) => previewItem(item)),
    };
  }

  if (parsed.invalid > 0 && !skipInvalid) {
    throw new ActionError(422, "invalid_params", parsed.issues);
  }
  if (parsed.items.length === 0) {
    throw new ActionError(422, "invalid_params", parsed.issues);
  }

  const result: IngestBatchResult = await ingestBadcases(
    deps,
    actor,
    {
      source: "csv_import",
      batch_id: batchId,
      items: parsed.items.map(({ item }) => item),
      delivery: {
        provider: "ingest",
        prefix: batchId,
        eventType: "cases.imported",
        connectorId: "ingest:csv_import",
      },
    },
  );

  return {
    dry_run: false,
    total: parsed.total,
    valid: parsed.items.length,
    invalid: parsed.invalid,
    created: result.ingested,
    deduplicated: result.deduplicated,
    ...(result.reopened === undefined ? {} : { reopened: result.reopened }),
    issues: parsed.issues,
    cluster_ids: result.cluster_ids,
    batch_id: batchId,
    ...(result.duplicate === true ? { duplicate: true } : {}),
  };
}
