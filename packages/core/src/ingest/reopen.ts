import { and, desc, eq, sql } from "drizzle-orm";
import { writeAuditLog } from "../audit/log";
import type { Database } from "../db/database";
import {
  caseEvents,
  cases,
  type CaseSeverity,
  type CaseSignalType,
  type CaseSource,
} from "../db/schema";

/**
 * L1 recurrence (design D5). A fresh observation that only matches a closed
 * case reopens the most recently closed one instead of creating a duplicate.
 * The conditional UPDATE makes concurrent reopen attempts collapse to one.
 */

export interface ReopenObservation {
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
  roundId?: string;
  rulesetVersion?: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
}

export interface ReopenResult {
  caseId: string;
  clusterId: string | null;
  previousClusterId: string | null;
}

const SEVERITY_RANK: Record<CaseSeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const MAX_TAGS = 50;

function maxSeverity(
  current: CaseSeverity,
  incoming: CaseSeverity,
): CaseSeverity {
  return SEVERITY_RANK[incoming] > SEVERITY_RANK[current]
    ? incoming
    : current;
}

function unionStrings(current: string[], incoming: string[]): string[] {
  const out = [...current];
  for (const value of incoming) {
    if (!out.includes(value)) out.push(value);
  }
  return out.slice(0, MAX_TAGS);
}

function parseStringArray(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** Reopen the most recent closed case for this tenant + query hash, or null. */
export async function reopenClosedCaseForHash(
  db: Database,
  tenantId: string,
  observation: ReopenObservation,
): Promise<ReopenResult | null> {
  const [candidate] = await db
    .select()
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        eq(cases.queryHash, observation.queryHash),
        eq(cases.status, "closed"),
      ),
    )
    .orderBy(desc(cases.updatedAt), desc(cases.id))
    .limit(1);
  if (candidate === undefined) return null;

  const tags = unionStrings(
    parseStringArray(candidate.symptomTagsJson),
    observation.tags,
  );
  const reasons = unionStrings(
    parseStringArray(candidate.reasonsJson),
    observation.reasons,
  );
  const severity = maxSeverity(candidate.severity, observation.severity);
  const now = new Date();

  const updated = await db.runSql(sql`
    UPDATE cases
    SET status = 'reopened',
        recurrence_count = recurrence_count + 1,
        affected_pv = affected_pv + ${observation.affectedPv},
        occurrence_count = occurrence_count + 1,
        severity = ${severity},
        symptom_tags_json = ${tags.length === 0 ? null : JSON.stringify(tags)},
        reasons_json = ${reasons.length === 0 ? null : JSON.stringify(reasons)},
        title = COALESCE(title, ${observation.title ?? null}),
        description = COALESCE(description, ${observation.description ?? null}),
        experiment_id = COALESCE(experiment_id, ${observation.experimentId ?? null}),
        variant_key = COALESCE(variant_key, ${observation.variantKey ?? null}),
        source_round_id = COALESCE(source_round_id, ${observation.roundId ?? null}),
        cluster_id = CASE
          WHEN cluster_id IN (
            SELECT id FROM problem_clusters
            WHERE tenant_id = ${tenantId} AND status = 'closed'
          ) THEN NULL
          ELSE cluster_id
        END,
        updated_at = ${Math.floor(now.getTime() / 1_000)}
    WHERE id = ${candidate.id} AND status = 'closed'
  `);

  if (updated.changes === 0) return null;

  await db.unitOfWork((tx) => [
    tx.insert(caseEvents).values({
      id: crypto.randomUUID(),
      caseId: candidate.id,
      actorType: "system",
      actorId: null,
      kind: "transition",
      fromStatus: "closed",
      toStatus: "reopened",
      payload: JSON.stringify({ reason: "recurrence", queryHash: observation.queryHash }),
      createdAt: now,
    }),
    tx.insert(caseEvents).values({
      id: crypto.randomUUID(),
      caseId: candidate.id,
      actorType: "system",
      actorId: null,
      kind: "evidence",
      payload: JSON.stringify({
        type: "ingest_reopen",
        source: observation.source,
        affectedPv: observation.affectedPv,
        traceId: observation.traceId ?? null,
        roundId: observation.roundId ?? null,
        rulesetVersion: observation.rulesetVersion ?? null,
        metadata: observation.metadata ?? null,
      }),
      createdAt: now,
    }),
  ]);

  await writeAuditLog(db, {
    tenantId,
    userId: null,
    action: "case.reopen",
    entity: "case",
    entityId: candidate.id,
    detail: {
      queryHash: observation.queryHash,
      previousClosedAt: candidate.updatedAt,
      previousSeverity: candidate.severity,
      source: observation.source,
    },
  });

  const [row] = await db
    .select({ clusterId: cases.clusterId })
    .from(cases)
    .where(eq(cases.id, candidate.id))
    .limit(1);

  return {
    caseId: candidate.id,
    clusterId: row?.clusterId ?? null,
    previousClusterId: candidate.clusterId,
  };
}
