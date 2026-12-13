/**
 * Pure helpers for the Case workbench: enriched create/update payloads,
 * server-driven transitions, and import-file guards.
 */

export type CaseSeverity = "low" | "medium" | "high" | "critical";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5_000;

export interface CaseCreateForm {
  query: string;
  severity: CaseSeverity;
  title: string;
  description: string;
  variantKey: string;
  affectedPv: number;
  experimentId: string;
  symptomTags: string;
}

export interface CaseUpdatePatch {
  assigneeId?: string | null;
  clusterId?: string | null;
  linkedRulesetVersion?: string | null;
  linkedExperimentId?: string | null;
}

export interface ImportIssueLike {
  line: number;
  message: string;
  field?: string;
}

export interface ImportResultLike {
  dry_run: boolean;
  total: number;
  valid: number;
  invalid: number;
  created: number;
  deduplicated: number;
  issues: ImportIssueLike[];
}

/** Tags and reasons accept comma or pipe separated input. */
export function parseListInput(value: string): string[] {
  const seen = new Set<string>();
  for (const part of value.split(/[,|]/u)) {
    const trimmed = part.trim();
    if (trimmed !== "") seen.add(trimmed);
  }
  return [...seen];
}

function nonEmpty(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function buildCaseCreateInput(
  form: CaseCreateForm,
): Record<string, unknown> {
  const input: Record<string, unknown> = {
    query: form.query.trim(),
    severity: form.severity,
  };

  const title = nonEmpty(form.title);
  const description = nonEmpty(form.description);
  const variantKey = nonEmpty(form.variantKey);
  const experimentId = nonEmpty(form.experimentId);
  const symptomTags = parseListInput(form.symptomTags);

  if (title !== undefined) input.title = title;
  if (description !== undefined) input.description = description;
  if (variantKey !== undefined) input.variantKey = variantKey;
  if (form.affectedPv > 0) input.affectedPv = form.affectedPv;
  if (experimentId !== undefined) input.experimentId = experimentId;
  if (symptomTags.length > 0) input.symptomTags = symptomTags;

  return input;
}

/**
 * Action inputs are `camelCase`. Explicit `undefined` means "leave unchanged",
 * while empty strings are normalised to `null` so links can be cleared.
 */
export function buildCaseUpdateInput(
  patch: CaseUpdatePatch,
): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  const keys = [
    "assigneeId",
    "clusterId",
    "linkedRulesetVersion",
    "linkedExperimentId",
  ] as const;

  for (const key of keys) {
    const value = patch[key];
    if (value === undefined) continue;
    input[key] = value === null || value.trim() === "" ? null : value.trim();
  }

  return input;
}

export function isTransitionAllowed(
  allowed: readonly string[] | undefined,
  to: string,
): boolean {
  return allowed !== undefined && allowed.includes(to);
}

export function detectImportFormat(
  filename: string,
): "csv" | "jsonl" | null {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) return "jsonl";
  return null;
}

export function validateImportFile(
  sizeBytes: number,
  options: { rowCount?: number } = {},
): string | null {
  if (sizeBytes > MAX_IMPORT_BYTES) {
    return "page.cases.import.errors.tooLarge";
  }
  if ((options.rowCount ?? 0) > MAX_IMPORT_ROWS) {
    return "page.cases.import.errors.tooManyRows";
  }
  return null;
}

export function summarizeImport(
  result: ImportResultLike,
): { key: string; params: Record<string, number> } {
  if (result.dry_run) {
    return {
      key: "page.cases.import.result.dryRun",
      params: {
        total: result.total,
        valid: result.valid,
        invalid: result.invalid,
      },
    };
  }
  return {
    key: "page.cases.import.result.committed",
    params: {
      created: result.created,
      deduplicated: result.deduplicated,
      invalid: result.invalid,
    },
  };
}

interface EventLike {
  kind?: string;
  payload?: unknown;
}

export function hasEnrichmentSkip(events: readonly EventLike[]): boolean {
  return events.some((event) => {
    if (event.kind !== "evidence") return false;
    if (event.payload === null || typeof event.payload !== "object") {
      return false;
    }
    return (event.payload as { type?: unknown }).type === "enrichment_skipped";
  });
}
