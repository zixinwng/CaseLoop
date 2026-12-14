import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { eventActor } from "../actions/case";
import { ActionError, type Actor } from "../actions/types";
import { assignClusterForCase, findCluster } from "../cluster/assignment";
import { maybeEnqueueClusterAttribution } from "../cluster/attribution";
import type { NormalizedItem } from "../connector/rest";
import { captureIngestSnapshotCore } from "../domain/capture";
import type { Database } from "../db/database";
import {
  CASE_SOURCES,
  caseEvents,
  cases,
  searchConnectors,
  type CaseSeverity,
  type CaseSignalType,
  type CaseSource,
} from "../db/schema";
import { computeQueryHash, sha256Hex } from "../domain/query-hash";
import type { ActionServices } from "../runtime/services";
import {
  findDelivery,
  recordDelivery,
  type DeliveryProvider,
} from "./deliveries";
import { reopenClosedCaseForHash } from "./reopen";

/**
 * Multi-source Badcase ingest: validation limits, L1 deterministic merge and
 * the per-item idempotency ledger (design D3/D4/D16). L2 clustering is wired
 * in by `assignClusterForCase` where available.
 */

export const INGEST_LIMITS = {
  maxItems: 200,
  maxQueryChars: 500,
  maxDescriptionChars: 10_000,
  maxTagCount: 50,
  maxTagChars: 200,
  maxSnapshotItems: 100,
  maxRulesetVersionChars: 64,
  maxBodyBytes: 5 * 1024 * 1024,
} as const;

export const INGEST_SIGNAL_TYPES = [
  "zero_result",
  "low_relevance",
  "low_ctr",
  "feedback",
  "other",
] as const satisfies readonly CaseSignalType[];

export const INGEST_SEVERITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const satisfies readonly CaseSeverity[];

const tagSchema = z
  .string()
  .trim()
  .min(1)
  .max(INGEST_LIMITS.maxTagChars);

const snapshotItemSchema = z
  .object({
    rank: z.number().int().positive().optional(),
    item_id: z.string().trim().min(1).max(500),
    title: z.string().max(2_000).nullish(),
    category: z.string().max(500).nullish(),
    imageUrl: z.string().max(2_000).nullish(),
    price: z.string().max(200).nullish(),
    attrs: z.record(z.string(), z.unknown()).nullish(),
  })
  .passthrough();

export const ingestItemSchema = z.object({
  query: z.string().trim().min(1).max(INGEST_LIMITS.maxQueryChars),
  source: z.enum(CASE_SOURCES).optional(),
  signal_type: z.enum(INGEST_SIGNAL_TYPES).optional(),
  severity: z.enum(INGEST_SEVERITIES).optional(),
  affected_pv: z.number().int().min(0).max(1_000_000_000).optional(),
  title: z.string().trim().max(1_000).optional(),
  description: z.string().max(INGEST_LIMITS.maxDescriptionChars).optional(),
  symptom_tags: z.array(tagSchema).max(INGEST_LIMITS.maxTagCount).optional(),
  reasons: z.array(tagSchema).max(INGEST_LIMITS.maxTagCount).optional(),
  experiment_id: z.string().trim().min(1).max(200).optional(),
  variant_key: z.string().trim().min(1).max(200).optional(),
  ruleset_version: z
    .string()
    .trim()
    .min(1)
    .max(INGEST_LIMITS.maxRulesetVersionChars)
    .optional(),
  round_id: z.string().trim().min(1).max(200).optional(),
  snapshot_items: z
    .array(snapshotItemSchema)
    .max(INGEST_LIMITS.maxSnapshotItems)
    .optional(),
  metadata: z
    .record(z.string(), z.unknown())
    .refine(
      (value) => new TextEncoder().encode(JSON.stringify(value)).length <= 32 * 1024,
      { message: "metadata exceeds 32 KiB" },
    )
    .optional(),
});

export type IngestItemInput = z.infer<typeof ingestItemSchema>;

export const ingestBatchSchema = z.object({
  source: z.enum(CASE_SOURCES).optional(),
  batch_id: z.string().trim().min(1).max(200).optional(),
  items: z
    .array(ingestItemSchema)
    .min(1)
    .max(INGEST_LIMITS.maxItems),
  trace_id: z.string().trim().min(1).max(200).optional(),
});

export type IngestBatchInput = z.infer<typeof ingestBatchSchema> & {
  /** Internal delivery override used by QueryJudge sync and imports. */
  delivery?: {
    provider: DeliveryProvider;
    prefix: string;
    eventType: string;
    connectorId?: string;
  };
};

export interface IngestBatchResult {
  ingested: number;
  deduplicated: number;
  cluster_ids: string[];
  batch_id: string;
  duplicate?: boolean;
  /** Optional additive field: closed cases reopened as recurrences. */
  reopened?: number;
}

export interface IngestDeps {
  db: Database;
  services: ActionServices;
  fetchFn?: typeof fetch;
  /**
   * Optional L2 hook (design D5). The ingest core never depends on the
   * clustering module, which keeps L1 usable on its own.
   */
  assignCluster?: (input: {
    tenantId: string;
    caseId: string;
    query: string;
    signalType: CaseSignalType;
  }) => Promise<string | null>;
}

const SEVERITY_RANK: Record<CaseSeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

function maxSeverity(
  current: CaseSeverity,
  incoming: CaseSeverity | undefined,
): CaseSeverity {
  if (incoming === undefined) return current;
  return SEVERITY_RANK[incoming] > SEVERITY_RANK[current] ? incoming : current;
}

function unionStrings(
  current: string[],
  incoming: string[] | undefined,
): string[] {
  const out = [...current];
  for (const value of incoming ?? []) {
    if (!out.includes(value)) out.push(value);
  }
  return out.slice(0, INGEST_LIMITS.maxTagCount);
}

function parseStringArray(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // Corrupt legacy data degrades to an empty array.
  }
  return [];
}

function normalizeSnapshotItems(
  items: IngestItemInput["snapshot_items"],
): NormalizedItem[] {
  return (items ?? []).map((item, index) => ({
    item_id: item.item_id,
    title: item.title ?? null,
    category: item.category ?? null,
    imageUrl: item.imageUrl ?? null,
    price: item.price ?? null,
    attrs: item.attrs ?? null,
    rank: item.rank ?? index + 1,
  }));
}

interface GroupedObservation {
  queryHash: string;
  query: string;
  source: CaseSource;
  signalType?: CaseSignalType;
  severity: CaseSeverity;
  affectedPv: number;
  title?: string;
  description?: string;
  tags: string[];
  reasons: string[];
  experimentId?: string;
  variantKey?: string;
  rulesetVersion?: string;
  roundId?: string;
  snapshotItems?: NormalizedItem[];
  metadata?: Record<string, unknown>;
  traceId?: string;
}

function groupItems(
  input: IngestBatchInput,
  hashes: Map<IngestItemInput, string>,
): Map<string, GroupedObservation> {
  const groups = new Map<string, GroupedObservation>();

  for (const item of input.items) {
    const queryHash = hashes.get(item);
    if (queryHash === undefined) continue;

    const existing = groups.get(queryHash);
    if (existing === undefined) {
      groups.set(queryHash, {
        queryHash,
        query: item.query,
        source: item.source ?? input.source ?? "manual",
        ...(item.signal_type === undefined
          ? {}
          : { signalType: item.signal_type }),
        severity: item.severity ?? "medium",
        affectedPv: item.affected_pv ?? 0,
        ...(item.title === undefined ? {} : { title: item.title }),
        ...(item.description === undefined
          ? {}
          : { description: item.description }),
        tags: unionStrings([], item.symptom_tags),
        reasons: unionStrings([], item.reasons),
        ...(item.experiment_id === undefined
          ? {}
          : { experimentId: item.experiment_id }),
        ...(item.variant_key === undefined
          ? {}
          : { variantKey: item.variant_key }),
        ...(item.ruleset_version === undefined
          ? {}
          : { rulesetVersion: item.ruleset_version }),
        ...(item.round_id === undefined ? {} : { roundId: item.round_id }),
        ...(item.snapshot_items === undefined
          ? {}
          : { snapshotItems: normalizeSnapshotItems(item.snapshot_items) }),
        ...(item.metadata === undefined ? {} : { metadata: item.metadata }),
        ...(() => {
          const traceId =
            input.trace_id ??
            (typeof item.metadata?.trace_id === "string"
              ? item.metadata.trace_id
              : undefined);
          return traceId === undefined ? {} : { traceId };
        })(),
      });
      continue;
    }

    existing.affectedPv = Math.max(
      existing.affectedPv,
      item.affected_pv ?? 0,
    );
    existing.severity = maxSeverity(existing.severity, item.severity);
    existing.tags = unionStrings(existing.tags, item.symptom_tags);
    existing.reasons = unionStrings(existing.reasons, item.reasons);
    if (existing.signalType === undefined && item.signal_type !== undefined) {
      existing.signalType = item.signal_type;
    }
    if (existing.title === undefined && item.title !== undefined) {
      existing.title = item.title;
    }
    if (existing.description === undefined && item.description !== undefined) {
      existing.description = item.description;
    }
    if (existing.experimentId === undefined && item.experiment_id !== undefined) {
      existing.experimentId = item.experiment_id;
    }
    if (existing.variantKey === undefined && item.variant_key !== undefined) {
      existing.variantKey = item.variant_key;
    }
    if (existing.roundId === undefined && item.round_id !== undefined) {
      existing.roundId = item.round_id;
    }
    if (existing.rulesetVersion === undefined && item.ruleset_version !== undefined) {
      existing.rulesetVersion = item.ruleset_version;
    }
    if (
      existing.snapshotItems === undefined &&
      item.snapshot_items !== undefined
    ) {
      existing.snapshotItems = normalizeSnapshotItems(item.snapshot_items);
    }
  }

  return groups;
}

function payloadHashOf(group: GroupedObservation): Promise<string> {
  return sha256Hex(
    JSON.stringify({
      query: group.query,
      source: group.source,
      signalType: group.signalType ?? null,
      severity: group.severity,
      affectedPv: group.affectedPv,
      title: group.title ?? null,
      description: group.description ?? null,
      tags: group.tags,
      reasons: group.reasons,
      experimentId: group.experimentId ?? null,
      variantKey: group.variantKey ?? null,
      rulesetVersion: group.rulesetVersion ?? null,
      roundId: group.roundId ?? null,
      snapshotItems: group.snapshotItems ?? null,
    }),
  );
}

async function findOpenCaseByHash(
  db: Database,
  tenantId: string,
  queryHash: string,
) {
  const [row] = await db
    .select()
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        eq(cases.queryHash, queryHash),
        ne(cases.status, "closed"),
      ),
    )
    .orderBy(desc(cases.createdAt), desc(cases.id))
    .limit(1);
  return row;
}

async function tenantHasConnector(
  db: Database,
  tenantId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: searchConnectors.id })
    .from(searchConnectors)
    .where(eq(searchConnectors.tenantId, tenantId))
    .limit(1);
  return row !== undefined;
}

function ingestContextPayload(group: GroupedObservation): string {
  return JSON.stringify({
    type: "ingest_context",
    source: group.source,
    signalType: group.signalType ?? null,
    roundId: group.roundId ?? null,
    rulesetVersion: group.rulesetVersion ?? null,
    experimentId: group.experimentId ?? null,
    traceId: group.traceId ?? null,
    metadata: group.metadata ?? null,
  });
}

/**
 * Ingest one validated batch. Groups by `query_hash`, applies the same-batch
 * PV rule, merges into the open Case (never `closed`), records per-item
 * idempotency when a batch id exists, and attaches snapshots/evidence.
 */
export async function ingestBadcases(
  deps: IngestDeps,
  actor: Actor,
  input: IngestBatchInput,
): Promise<IngestBatchResult> {
  const { db } = deps;
  const tenantId = actor.tenantId;
  const batchId =
    input.batch_id ??
    `ing_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;

  const hashes = new Map<IngestItemInput, string>();
  await Promise.all(
    input.items.map(async (item) => {
      hashes.set(item, await computeQueryHash(item.query));
    }),
  );
  const groups = groupItems(input, hashes);

  const deliveryPrefix = input.delivery?.prefix ?? input.batch_id;
  const provider = input.delivery?.provider ?? "ingest";
  const eventType = input.delivery?.eventType ?? "badcases.ingested";

  let ingested = 0;
  let deduplicated = 0;
  let reopened = 0;
  let skipped = 0;
  const clusterIds = new Set<string>();
  const now = new Date();

  for (const group of groups.values()) {
    const payloadHash = await payloadHashOf(group);
    let deliveryId: string | undefined;
    if (deliveryPrefix !== undefined) {
      deliveryId = `${deliveryPrefix}:${group.queryHash}`;
      const existing = await findDelivery(db, {
        tenantId,
        provider,
        deliveryId,
      });
      if (existing !== undefined) {
        if (existing.payloadHash !== payloadHash) {
          throw new ActionError(409, "payload_mismatch");
        }
        deduplicated += 1;
        skipped += 1;
        const existingCase = await findOpenCaseByHash(
          db,
          tenantId,
          group.queryHash,
        );
        if (existingCase?.clusterId != null) {
          clusterIds.add(existingCase.clusterId);
        }
        continue;
      }
    }

    const caseId = crypto.randomUUID();
    const tagsJson =
      group.tags.length === 0 ? null : JSON.stringify(group.tags);
    const reasonsJson =
      group.reasons.length === 0 ? null : JSON.stringify(group.reasons);

    const inserted = await db.runSql(sql`
      INSERT INTO cases (
        id, tenant_id, query, query_hash, title, description, source, severity,
        signal_type, affected_pv, occurrence_count, symptom_tags_json,
        reasons_json, experiment_id, variant_key, source_round_id
      )
      SELECT ${caseId}, ${tenantId}, ${group.query}, ${group.queryHash},
             ${group.title ?? null}, ${group.description ?? null},
             ${group.source}, ${group.severity},
             ${group.signalType ?? "low_relevance"}, ${group.affectedPv}, 1,
             ${tagsJson}, ${reasonsJson}, ${group.experimentId ?? null},
             ${group.variantKey ?? null}, ${group.roundId ?? null}
      WHERE NOT EXISTS (
        SELECT 1 FROM cases
        WHERE tenant_id = ${tenantId}
          AND query_hash = ${group.queryHash}
      )
    `);

    let resolvedCaseId: string = caseId;
    let targetSignalType: CaseSignalType =
      group.signalType ?? "low_relevance";

    if (inserted.changes > 0) {
      resolvedCaseId = caseId;
      ingested += 1;
      await db.insert(caseEvents).values({
        id: crypto.randomUUID(),
        caseId,
        ...eventActor(actor),
        kind: "evidence",
        payload: ingestContextPayload(group),
        createdAt: now,
      });
    } else {
      let existing = await findOpenCaseByHash(
        db,
        tenantId,
        group.queryHash,
      );
      let didReopen = false;

      if (existing === undefined) {
        const reopenedCase = await reopenClosedCaseForHash(db, tenantId, {
          queryHash: group.queryHash,
          query: group.query,
          source: group.source,
          ...(group.signalType === undefined
            ? {}
            : { signalType: group.signalType }),
          severity: group.severity,
          affectedPv: group.affectedPv,
          ...(group.title === undefined ? {} : { title: group.title }),
          ...(group.description === undefined
            ? {}
            : { description: group.description }),
          tags: group.tags,
          reasons: group.reasons,
          ...(group.experimentId === undefined
            ? {}
            : { experimentId: group.experimentId }),
          ...(group.variantKey === undefined
            ? {}
            : { variantKey: group.variantKey }),
          ...(group.roundId === undefined ? {} : { roundId: group.roundId }),
          ...(group.rulesetVersion === undefined
            ? {}
            : { rulesetVersion: group.rulesetVersion }),
          ...(group.traceId === undefined ? {} : { traceId: group.traceId }),
          ...(group.metadata === undefined
            ? {}
            : { metadata: group.metadata }),
        });

        if (reopenedCase !== null) {
          didReopen = true;
          reopened += 1;
          deduplicated += 1;
          resolvedCaseId = reopenedCase.caseId;
          const [reopenedRow] = await db
            .select()
            .from(cases)
            .where(eq(cases.id, reopenedCase.caseId))
            .limit(1);
          targetSignalType =
            reopenedRow?.signalType ?? group.signalType ?? "low_relevance";
          if (reopenedCase.clusterId !== null) {
            clusterIds.add(reopenedCase.clusterId);
          }
        } else {
          // A concurrent reopen may have won; merge into the now-open case.
          existing = await findOpenCaseByHash(
            db,
            tenantId,
            group.queryHash,
          );
        }
      }

      if (!didReopen) {
      if (existing === undefined) {
        // A concurrent close between the insert and the read: retry once with
        // a direct insert (the next observation will merge normally).
        await db.insert(cases).values({
          id: caseId,
          tenantId,
          query: group.query,
          queryHash: group.queryHash,
          title: group.title ?? null,
          description: group.description ?? null,
          source: group.source,
          severity: group.severity,
          signalType: group.signalType ?? "low_relevance",
          affectedPv: group.affectedPv,
          occurrenceCount: 1,
          symptomTagsJson: tagsJson,
          reasonsJson: reasonsJson,
          experimentId: group.experimentId ?? null,
          variantKey: group.variantKey ?? null,
          sourceRoundId: group.roundId ?? null,
          createdAt: now,
          updatedAt: now,
        });
        resolvedCaseId = caseId;
        ingested += 1;
        await db.insert(caseEvents).values({
          id: crypto.randomUUID(),
          caseId,
          ...eventActor(actor),
          kind: "evidence",
          payload: ingestContextPayload(group),
          createdAt: now,
        });
      } else {
        resolvedCaseId = existing.id;
        deduplicated += 1;

        const existingTags = parseStringArray(existing.symptomTagsJson);
        const existingReasons = parseStringArray(existing.reasonsJson);
        const mergedTags = unionStrings(existingTags, group.tags);
        const mergedReasons = unionStrings(existingReasons, group.reasons);
        const severity = maxSeverity(existing.severity, group.severity);

        const signalConflict =
          group.signalType !== undefined &&
          group.signalType !== existing.signalType &&
          existing.signalType !== "other";
        targetSignalType = signalConflict ? "other" : existing.signalType;

        await db.unitOfWork((tx) => [
          tx
            .update(cases)
            .set({
              affectedPv: existing.affectedPv + group.affectedPv,
              occurrenceCount: existing.occurrenceCount + 1,
              severity,
              signalType: targetSignalType,
              symptomTagsJson:
                mergedTags.length === 0 ? null : JSON.stringify(mergedTags),
              reasonsJson:
                mergedReasons.length === 0
                  ? null
                  : JSON.stringify(mergedReasons),
              title: existing.title ?? group.title ?? null,
              description: existing.description ?? group.description ?? null,
              experimentId: existing.experimentId ?? group.experimentId ?? null,
              variantKey: existing.variantKey ?? group.variantKey ?? null,
              sourceRoundId:
                existing.sourceRoundId ?? group.roundId ?? null,
              updatedAt: now,
            })
            .where(eq(cases.id, existing.id)),
          tx.insert(caseEvents).values({
            id: crypto.randomUUID(),
            caseId: existing.id,
            ...eventActor(actor),
            kind: "evidence",
            payload: JSON.stringify({
              type: "ingest_merge",
              source: group.source,
              affectedPv: group.affectedPv,
              traceId: group.traceId ?? null,
              signalTypeConflict: signalConflict,
              roundId: group.roundId ?? null,
              rulesetVersion: group.rulesetVersion ?? null,
              metadata: group.metadata ?? null,
            }),
            createdAt: now,
          }),
        ]);
        if (existing.clusterId != null) clusterIds.add(existing.clusterId);
      }
      }
    }

    if (group.snapshotItems !== undefined) {
      await captureIngestSnapshotCore(
        { db, services: deps.services },
        {
          tenantId,
          caseId: resolvedCaseId,
          query: group.query,
          connectorId:
            input.delivery?.connectorId ?? `ingest:${group.source}`,
          items: group.snapshotItems,
          actor,
        },
      );
    } else if (inserted.changes > 0) {
      const hasConnector = await tenantHasConnector(db, tenantId);
      if (!hasConnector) {
        await db.insert(caseEvents).values({
          id: crypto.randomUUID(),
          caseId: resolvedCaseId,
          ...eventActor(actor),
          kind: "evidence",
          payload: JSON.stringify({
            type: "enrichment_skipped",
            reason: "no_connector",
          }),
          createdAt: now,
        });
      } else if (deps.services.enrichQueue !== undefined) {
        try {
          await deps.services.enrichQueue.send({
            caseId: resolvedCaseId,
            tenantId,
          });
        } catch (error) {
          console.error("ingest: enrichment enqueue failed", error);
        }
      }
    }

    let assignedClusterId: string | null = null;
    if (deps.assignCluster !== undefined) {
      assignedClusterId = await deps.assignCluster({
        tenantId,
        caseId: resolvedCaseId,
        query: group.query,
        signalType: targetSignalType,
      });
    } else {
      assignedClusterId = await assignClusterForCase(
        {
          db,
          services: deps.services,
          ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
        },
        {
          tenantId,
          caseId: resolvedCaseId,
          query: group.query,
          signalType: targetSignalType,
        },
      );
    }

    if (assignedClusterId !== null) {
      clusterIds.add(assignedClusterId);
      const clusterRow = await findCluster(db, tenantId, assignedClusterId);
      if (clusterRow !== undefined) {
        await maybeEnqueueClusterAttribution(
          deps.services,
          tenantId,
          assignedClusterId,
          clusterRow.caseCount,
          clusterRow.status,
        );
      }
    }

    if (deliveryId !== undefined) {
      await recordDelivery(db, {
        tenantId,
        provider,
        deliveryId,
        eventType,
        payloadHash,
      });
    }
  }

  const duplicate = skipped > 0 && skipped === groups.size;

  return {
    ingested,
    deduplicated,
    cluster_ids: [...clusterIds],
    batch_id: batchId,
    ...(duplicate ? { duplicate: true } : {}),
    ...(reopened > 0 ? { reopened } : {}),
  };
}
