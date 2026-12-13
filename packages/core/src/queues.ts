/** Body of the CASE_ENRICH queue message produced by case.create. */
export interface EnrichQueueMessage {
  caseId: string;
  tenantId: string;
}

/**
 * Body of the CASE_INGEST queue message produced by multi-source ingest and
 * the QueryJudge round-completed webhook. Batch 2 wires the consumers.
 */
export interface IngestQueueMessage {
  tenantId: string;
  /** QueryJudge round to pull (webhook path). */
  roundId?: string;
  maxScore?: number;
  projectId?: string;
  /** Ingest batch already persisted for L1/L2 processing. */
  batchId?: string;
}

/** CASE_ATTRIBUTION carries case-level or cluster-level attribution work. */
export type AttributionQueueMessage =
  | { kind: "case"; caseId: string; tenantId: string }
  | { kind: "cluster"; clusterId: string; tenantId: string };
