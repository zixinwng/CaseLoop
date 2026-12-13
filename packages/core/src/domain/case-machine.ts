import type {
  AttributionCategory,
  CaseSeverity,
  CaseSignalType,
  CaseSource,
  CaseStatus,
} from "../db/schema";
import type {
  attributions,
  attributionRuns,
  caseEvents,
  cases,
} from "../db/schema";

/**
 * The case lifecycle: `new → triaged → attributed → fixing → verified →
 * closed`, plus `closed → reopened → triaged`. Offline evaluation belongs to
 * QueryJudge, rule replay to RulePilot, and online verification to TrafficLab;
 * CaseLoop only tracks whether a fix was verified.
 */
export const TRANSITIONS: Record<CaseStatus, CaseStatus[]> = {
  new: ["triaged"],
  triaged: ["attributed"],
  attributed: ["fixing", "triaged"],
  fixing: ["verified"],
  verified: ["closed"],
  closed: ["reopened"],
  reopened: ["triaged"],
};

export class InvalidTransition extends Error {
  constructor(
    public from: CaseStatus,
    public to: CaseStatus,
  ) {
    super(`invalid transition: ${from} -> ${to}`);
    this.name = "InvalidTransition";
  }
}

export function assertTransition(from: CaseStatus, to: CaseStatus): void {
  if (!TRANSITIONS[from].includes(to)) {
    throw new InvalidTransition(from, to);
  }
}

/**
 * Server-provided transition list for clients. The Web UI must not ship its
 * own copy of the state machine.
 */
export function allowedTransitions(from: CaseStatus): CaseStatus[] {
  return [...TRANSITIONS[from]];
}

export interface CaseEventDto {
  id: string;
  caseId: string;
  actorType: "user" | "token" | "system";
  actorId: string | null;
  kind: "transition" | "attribution" | "evidence" | "snapshot" | "note";
  fromStatus: CaseStatus | null;
  toStatus: CaseStatus | null;
  /** JSON payload, parsed when valid. */
  payload: unknown;
  createdAt: Date;
}

export interface AttributionDto {
  id: string;
  caseId: string;
  category: AttributionCategory;
  hypothesis: string;
  confidence: number | null;
  /** JSON evidence array, parsed when valid. */
  evidence: unknown;
  status: "proposed" | "confirmed" | "rejected";
  proposedBy: "human" | "agent";
  createdAt: Date;
}

/** Detail read model for the newest attribution playbook run. */
export interface AttributionRunSummary {
  id: string;
  status: "running" | "completed" | "failed";
  llmError: string | null;
  createdAt: Date;
}

export interface CaseDto {
  id: string;
  query: string;
  queryHash: string;
  title: string | null;
  description: string | null;
  source: CaseSource;
  status: CaseStatus;
  severity: CaseSeverity;
  signalType: CaseSignalType;
  affectedPv: number;
  occurrenceCount: number;
  symptomTags: string[];
  reasons: string[];
  assigneeId: string | null;
  currentAttributionId: string | null;
  clusterId: string | null;
  variantId: string | null;
  variantKey: string | null;
  sourceRoundId: string | null;
  experimentId: string | null;
  linkedRulesetVersion: string | null;
  linkedExperimentId: string | null;
  recurrenceCount: number;
  createdAt: Date;
  updatedAt: Date;
  events?: CaseEventDto[];
  currentAttribution?: AttributionDto;
  /** Latest proposed attribution, waiting for a human decision. */
  pendingAttribution?: AttributionDto;
  /** Most recent attribution-run summary, for the "last failure" hint. */
  latestAttributionRun?: AttributionRunSummary;
  /** Server-provided state-machine edges for this case. */
  allowedTransitions?: CaseStatus[];
  /** Contract field name (`allowed_transitions[]`). */
  allowed_transitions?: CaseStatus[];
  deduped?: boolean;
}

/** Stored JSON columns tolerate legacy/plain-text values, as audit does. */
function parseJson(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/** String-array columns degrade invalid or non-array JSON to `[]`. */
function parseStringArray(value: string | null): string[] {
  if (value === null) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // fall through
  }
  return [];
}

function serializeEvent(row: typeof caseEvents.$inferSelect): CaseEventDto {
  return {
    id: row.id,
    caseId: row.caseId,
    actorType: row.actorType,
    actorId: row.actorId,
    kind: row.kind,
    fromStatus: row.fromStatus as CaseStatus | null,
    toStatus: row.toStatus as CaseStatus | null,
    payload: parseJson(row.payload),
    createdAt: row.createdAt,
  };
}

export function serializeAttribution(
  row: typeof attributions.$inferSelect,
): AttributionDto {
  return {
    id: row.id,
    caseId: row.caseId,
    category: row.category,
    hypothesis: row.hypothesis,
    confidence: row.confidence,
    evidence: parseJson(row.evidence),
    status: row.status,
    proposedBy: row.proposedBy,
    createdAt: row.createdAt,
  };
}

/**
 * Case rows never leak `tenantId`: the caller already resolved the actor's
 * tenant, exactly like the M1 member/token DTOs.
 */
export function serializeCase(
  row: typeof cases.$inferSelect,
  events?: (typeof caseEvents.$inferSelect)[],
  attribution?: typeof attributions.$inferSelect,
  pendingAttribution?: typeof attributions.$inferSelect,
  latestAttributionRun?: typeof attributionRuns.$inferSelect,
): CaseDto {
  const dto: CaseDto = {
    id: row.id,
    query: row.query,
    queryHash: row.queryHash,
    title: row.title,
    description: row.description,
    source: row.source,
    status: row.status,
    severity: row.severity,
    signalType: row.signalType,
    affectedPv: row.affectedPv,
    occurrenceCount: row.occurrenceCount,
    symptomTags: parseStringArray(row.symptomTagsJson),
    reasons: parseStringArray(row.reasonsJson),
    assigneeId: row.assigneeId,
    currentAttributionId: row.currentAttributionId,
    clusterId: row.clusterId,
    variantId: row.variantId,
    variantKey: row.variantKey,
    sourceRoundId: row.sourceRoundId,
    experimentId: row.experimentId,
    linkedRulesetVersion: row.linkedRulesetVersion,
    linkedExperimentId: row.linkedExperimentId,
    recurrenceCount: row.recurrenceCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (events !== undefined) {
    dto.events = events.map(serializeEvent);
  }
  if (attribution !== undefined) {
    dto.currentAttribution = serializeAttribution(attribution);
  }
  if (pendingAttribution !== undefined) {
    dto.pendingAttribution = serializeAttribution(pendingAttribution);
  }
  if (latestAttributionRun !== undefined) {
    dto.latestAttributionRun = {
      id: latestAttributionRun.id,
      status: latestAttributionRun.status,
      llmError: latestAttributionRun.llmError,
      createdAt: latestAttributionRun.createdAt,
    };
  }
  return dto;
}
