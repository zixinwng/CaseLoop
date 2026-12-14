import { z } from "zod";
import { defineAction } from "./types";
import { caseWritePermission } from "./case";
import {
  ingestBadcases,
  ingestBatchSchema,
  type IngestBatchResult,
} from "../ingest/core";
import {
  importCases,
  importInputSchema,
  type ImportInput,
  type ImportResult,
} from "../ingest/import";

/**
 * Contract-shaped multi-source ingest action (`snake_case` input, design D9).
 * The REST route and CLI/MCP share this one implementation.
 */
export const ingestCasesAction = defineAction<
  z.infer<typeof ingestBatchSchema>,
  IngestBatchResult
>({
  name: "case.ingest",
  description:
    "Ingest Badcases from any supported source (manual, queryjudge, online_signal, feedback, csv_import).",
  input: ingestBatchSchema,
  permission: caseWritePermission,
  trustDefault: "auto",
  audit: {
    entity: "ingest",
    entityId: (out) => out.batch_id,
    detail: (out) => ({
      ingested: out.ingested,
      deduplicated: out.deduplicated,
      reopened: out.reopened ?? 0,
      clusterIds: out.cluster_ids,
    }),
  },
  handler: (ctx, input) =>
    ingestBadcases(
      {
        db: ctx.db,
        services: ctx.services,
        fetchFn: ctx.fetchFn,
      },
      ctx.actor,
      input,
    ),
});

export const importCasesAction = defineAction<ImportInput, ImportResult>({
  name: "case.import",
  description:
    "Import Badcases from CSV or JSONL content with optional dry-run preview.",
  input: importInputSchema,
  permission: caseWritePermission,
  trustDefault: "auto",
  audit: {
    entity: "import",
    entityId: (out) => out.batch_id,
    detail: (out) => ({
      total: out.total,
      valid: out.valid,
      invalid: out.invalid,
      created: out.created,
      deduplicated: out.deduplicated,
    }),
  },
  handler: (ctx, input) =>
    importCases(
      {
        db: ctx.db,
        services: ctx.services,
        fetchFn: ctx.fetchFn,
      },
      ctx.actor,
      input,
    ),
});
