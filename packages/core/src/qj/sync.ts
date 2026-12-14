import type { Actor } from "../actions/types";
import { ActionError } from "../actions/types";
import type { Database } from "../db/database";
import { ingestBadcases, type IngestItemInput } from "../ingest/core";
import {
  loadQjConfig,
  qjLowScoreQueries,
  type QjConfig,
  type QjLowScorePage,
  type QjLowScoreQuery,
} from "./client";
import type { ActionServices } from "../runtime/services";

/**
 * Pull-based QueryJudge integration (CONTRACTS §3.1). QueryJudge is the source
 * of the low-score list; CaseLoop recomputes every `query_hash` and stores the
 * remaining fields as ingest evidence.
 */

const PAGE_LIMIT = 100;
const MAX_PAGES = 100;

export interface QjSyncInput {
  round_id: string;
  max_score?: number;
  project_id?: string;
}

export interface QjSyncResult {
  round_id: string;
  ingested: number;
  deduplicated: number;
  /** Optional additive field: closed cases reopened as recurrences. */
  reopened?: number;
  cluster_ids: string[];
}

export interface QjSyncDeps {
  db: Database;
  services: ActionServices;
  fetchFn?: typeof fetch;
}

function toIngestItem(
  query: QjLowScoreQuery,
  roundId: string,
): IngestItemInput {
  return {
    query: query.query,
    source: "queryjudge",
    signal_type: query.zero_result === true ? "zero_result" : "low_relevance",
    ...(query.daily_pv === undefined ? {} : { affected_pv: query.daily_pv }),
    ...(query.symptom_tags === undefined
      ? {}
      : { symptom_tags: query.symptom_tags }),
    ...(query.reasons === undefined ? {} : { reasons: query.reasons }),
    round_id: roundId,
    ...(query.top_k_items === undefined ||
    query.top_k_items.length === 0
      ? {}
      : {
          snapshot_items: query.top_k_items.map((item, index) => ({
            rank: item.rank ?? index + 1,
            item_id: item.item_id,
            title: item.title ?? null,
            category: item.category ?? null,
            imageUrl: item.imageUrl ?? null,
            price: item.price ?? null,
            attrs: item.attrs ?? null,
          })),
        }),
    metadata: {
      query_id: query.query_id ?? null,
      qj_query_hash: query.query_hash ?? null,
      avg_score: query.avg_score ?? null,
      zero_result: query.zero_result ?? null,
      error_tags: query.error_tags ?? null,
      category: query.category ?? null,
    },
  };
}

async function nextPage(
  config: QjConfig,
  roundId: string,
  maxScore: number,
  cursor: string | undefined,
  fetchFn: typeof fetch,
): Promise<QjLowScorePage> {
  try {
    return await qjLowScoreQueries(
      config,
      roundId,
      {
        maxScore,
        limit: PAGE_LIMIT,
        ...(cursor === undefined ? {} : { cursor }),
      },
      fetchFn,
    );
  } catch {
    // Any upstream failure is retryable; pages already ingested stay put and
    // are skipped by the per-item delivery ledger on the next attempt.
    throw new ActionError(503, "ingest_unavailable");
  }
}

export async function syncQueryJudgeRound(
  deps: QjSyncDeps,
  actor: Actor,
  input: QjSyncInput,
): Promise<QjSyncResult> {
  const config = await loadQjConfig(deps.db, deps.services, actor.tenantId);
  if (config === null) {
    throw new ActionError(409, "integration_not_configured");
  }
  if (input.project_id !== undefined && input.project_id !== config.projectId) {
    throw new ActionError(409, "integration_not_configured");
  }

  const maxScore = input.max_score ?? config.defaultMaxScore;
  const prefix = `round:${input.round_id}`;
  let cursor: string | undefined;
  let ingested = 0;
  let deduplicated = 0;
  let reopened = 0;
  const clusterIds = new Set<string>();

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await nextPage(
      config,
      input.round_id,
      maxScore,
      cursor,
      deps.fetchFn ?? fetch,
    );

    if (result.queries.length > 0) {
      const pageResult = await ingestBadcases(
        deps,
        actor,
        {
          source: "queryjudge",
          batch_id: prefix,
          items: result.queries.map((query) =>
            toIngestItem(query, input.round_id),
          ),
          delivery: {
            provider: "queryjudge",
            prefix,
            eventType: "queryjudge.low_score",
            connectorId: `queryjudge:${config.projectId}`,
          },
        },
      );
      ingested += pageResult.ingested;
      deduplicated += pageResult.deduplicated;
      reopened += pageResult.reopened ?? 0;
      for (const clusterId of pageResult.cluster_ids) clusterIds.add(clusterId);
    }

    if (result.next_cursor === null) break;
    cursor = result.next_cursor;
  }

  return {
    round_id: input.round_id,
    ingested,
    deduplicated,
    ...(reopened > 0 ? { reopened } : {}),
    cluster_ids: [...clusterIds],
  };
}
