import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { NormalizedItem } from "../connector/rest";
import {
  decryptCredential,
  loadCredentialKey,
} from "../crypto/credentials";
import type { Database } from "../db/database";
import { sisterLinks } from "../db/schema";
import type { ActionServices } from "../runtime/services";

/**
 * Read-only QueryJudge client. CaseLoop no longer creates rounds, imports
 * results, starts rounds or polls progress/metrics: offline evaluation belongs
 * to QueryJudge. Only the low-score pull, link config loading and error
 * mapping remain.
 */

export interface QjLinkConfig {
  project_id?: string;
  default_max_score?: number;
}

export const qjLinkConfigSchema = z
  .object({
    project_id: z.string().trim().min(1).optional(),
    default_max_score: z.number().positive().optional(),
  })
  .passthrough();

export interface QjConfig {
  baseUrl: string;
  projectId: string;
  token: string;
  defaultMaxScore: number;
}

export const DEFAULT_QJ_MAX_SCORE = 1.5;

export class QjError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
    this.name = "QjError";
  }
}

async function errorCode(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body !== null && typeof body === "object") {
      const error = (body as { error?: unknown }).error;
      if (typeof error === "string" && error.length > 0) return error;
      if (error !== null && typeof error === "object") {
        const code = (error as { code?: unknown }).code;
        if (typeof code === "string" && code.length > 0) return code;
      }
    }
  } catch {
    // Non-JSON error body: use the HTTP status below.
  }
  return `http_${response.status}`;
}

export async function qjRequest<T = unknown>(
  config: QjConfig,
  method: string,
  path: string,
  body?: unknown,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const base = config.baseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.token}`,
  };
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetchFn(`${base}/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new QjError(response.status, await errorCode(response));
  }
  if (response.status === 204) return undefined as T;

  const text = await response.text();
  if (text.trim() === "") return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new QjError(502, "invalid_response");
  }
}

/** One item of `GET /v1/rounds/:round_id/low-score-queries`. */
export interface QjLowScoreQuery {
  query_id?: string;
  query: string;
  query_hash?: string;
  avg_score?: number;
  zero_result?: boolean;
  error_tags?: string[];
  symptom_tags?: string[];
  reasons?: string[];
  daily_pv?: number;
  category?: string;
  top_k_items?: NormalizedItem[];
}

export interface QjLowScorePage {
  queries: QjLowScoreQuery[];
  next_cursor: string | null;
}

const lowScorePageSchema = z
  .object({
    queries: z.array(
      z
        .object({
          query: z.string(),
        })
        .passthrough(),
    ),
    next_cursor: z.string().nullable().optional(),
  })
  .passthrough();

/**
 * Pull one page of low-score queries for a round. The caller normalises and
 * re-hashes each query; QueryJudge's `query_hash` is advisory only.
 */
export async function qjLowScoreQueries(
  config: QjConfig,
  roundId: string,
  opts: { maxScore?: number; limit?: number; cursor?: string } = {},
  fetchFn: typeof fetch = fetch,
): Promise<QjLowScorePage> {
  const params = new URLSearchParams();
  params.set("max_score", String(opts.maxScore ?? config.defaultMaxScore));
  params.set("limit", String(opts.limit ?? 100));
  if (opts.cursor !== undefined) params.set("cursor", opts.cursor);

  const raw = await qjRequest<unknown>(
    config,
    "GET",
    `/rounds/${encodeURIComponent(roundId)}/low-score-queries?${params.toString()}`,
    undefined,
    fetchFn,
  );
  const parsed = lowScorePageSchema.safeParse(raw);
  if (!parsed.success) {
    throw new QjError(502, "invalid_response");
  }
  return {
    queries: parsed.data.queries as QjLowScoreQuery[],
    next_cursor: parsed.data.next_cursor ?? null,
  };
}

/**
 * Consumer-side loader: never throws. A missing row, missing credential key,
 * decrypt failure, or corrupt stored JSON all degrade to "not configured".
 * Reads the unified `sister_links` table (`type='queryjudge'`, enabled).
 */
export async function loadQjConfig(
  db: Database,
  services: ActionServices,
  tenantId: string,
): Promise<QjConfig | null> {
  try {
    const [row] = await db
      .select()
      .from(sisterLinks)
      .where(
        and(
          eq(sisterLinks.tenantId, tenantId),
          eq(sisterLinks.type, "queryjudge"),
          eq(sisterLinks.enabled, true),
        ),
      )
      .limit(1);
    if (
      row === undefined ||
      row.endpoint === null ||
      row.endpoint.trim() === "" ||
      row.tokenEncrypted === null
    ) {
      return null;
    }

    const key = await loadCredentialKey({
      CREDENTIAL_KEY: services.credentialKey,
    });
    if (key === null) return null;

    const token = await decryptCredential(key, row.tokenEncrypted);
    const parsed = qjLinkConfigSchema.safeParse(
      row.configJson === null ? {} : JSON.parse(row.configJson),
    );
    if (!parsed.success) return null;
    const projectId = parsed.data.project_id;
    if (projectId === undefined) return null;

    return {
      baseUrl: row.endpoint,
      projectId,
      token,
      defaultMaxScore:
        parsed.data.default_max_score ?? DEFAULT_QJ_MAX_SCORE,
    };
  } catch {
    return null;
  }
}
