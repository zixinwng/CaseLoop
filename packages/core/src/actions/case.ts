import { and, asc, desc, eq, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database";
import {
  attributions,
  attributionRuns,
  caseEvents,
  cases,
  CASE_SOURCES,
  CASE_STATUSES,
  type CaseSeverity,
  type CaseSignalType,
  type CaseSource,
  type CaseStatus,
} from "../db/schema";
import {
  allowedTransitions,
  assertTransition,
  InvalidTransition,
  serializeCase,
  type CaseDto,
} from "../domain/case-machine";
import {
  assignClusterForCase,
  findCluster,
  recomputeCluster,
} from "../cluster/assignment";
import { computeQueryHash } from "../domain/query-hash";
import { reopenClosedCaseForHash } from "../ingest/reopen";
import {
  assertActiveAssignee,
  experimentIdSchema,
  rulesetVersionSchema,
} from "../domain/linkage";
import type { ActionServices } from "../runtime/services";
import {
  ActionError,
  defineAction,
  type Actor,
  type Permission,
} from "./types";

export const CASE_PAGE_SIZE = 50;

export const CASE_SEVERITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const satisfies readonly CaseSeverity[];

export const caseReadPermission: Permission = {
  kind: "role",
  roles: ["tenant_admin", "member", "viewer"],
};

export const caseWritePermission: Permission = {
  kind: "role",
  roles: ["tenant_admin", "member"],
};

const SIGNAL_TYPES = [
  "zero_result",
  "low_relevance",
  "low_ctr",
  "feedback",
  "other",
] as const;

const stringList = z.array(z.string().trim().min(1).max(200)).max(50);

const createInput = z.object({
  query: z.string().trim().min(1).max(500),
  title: z.string().optional(),
  description: z.string().optional(),
  severity: z.enum(CASE_SEVERITIES).optional(),
  source: z.enum(CASE_SOURCES).default("manual"),
  signalType: z.enum(SIGNAL_TYPES).optional(),
  affectedPv: z.number().int().min(0).max(1_000_000_000).optional(),
  symptomTags: stringList.optional(),
  reasons: stringList.optional(),
  variantId: z.string().trim().min(1).max(200).optional(),
  // `variantKey` no longer requires `variantId` (design D18).
  variantKey: z.string().trim().min(1).max(200).optional(),
  sourceRoundId: z.string().trim().min(1).max(200).optional(),
  experimentId: z.string().trim().min(1).max(200).optional(),
});

const listInput = z.object({
  status: z.enum(CASE_STATUSES).optional(),
  source: z.enum(CASE_SOURCES).optional(),
  severity: z.enum(CASE_SEVERITIES).optional(),
  // Filters are ANDed at the same level; a key-only filter is intentionally
  // allowed so callers can search one variant key across experiments.
  variantId: z.string().trim().min(1).max(200).optional(),
  variantKey: z.string().trim().min(1).max(200).optional(),
  clusterId: z.string().trim().min(1).max(200).optional(),
  assigneeId: z.string().trim().min(1).max(200).optional(),
  signalType: z.enum(SIGNAL_TYPES).optional(),
  // `<unix-seconds>:<row-id>` — the id breaks ties within the same second.
  cursor: z
    .string()
    .regex(/^\d{1,10}:.+$/)
    .optional(),
});

const getInput = z.object({
  id: z.string().min(1),
});

const transitionInput = z.object({
  id: z.string().min(1),
  to: z.enum(CASE_STATUSES),
});

const updateInput = z.object({
  id: z.string().min(1),
  assigneeId: z.string().trim().min(1).max(200).nullable().optional(),
  severity: z.enum(CASE_SEVERITIES).optional(),
  clusterId: z.string().trim().min(1).max(200).nullable().optional(),
  linkedRulesetVersion: rulesetVersionSchema.nullable().optional(),
  linkedExperimentId: experimentIdSchema.nullable().optional(),
});

export interface CaseListOutput {
  rows: CaseDto[];
  nextCursor?: string;
}

export function eventActor(actor: Actor): {
  actorType: Actor["type"];
  actorId: string | null;
} {
  return { actorType: actor.type, actorId: actor.userId };
}

function cursorCondition(cursor: string): SQL | undefined {
  const separator = cursor.indexOf(":");
  const createdAt = new Date(Number(cursor.slice(0, separator)) * 1_000);
  const id = cursor.slice(separator + 1);
  return or(
    lt(cases.createdAt, createdAt),
    and(eq(cases.createdAt, createdAt), lt(cases.id, id)),
  );
}

/** Tenant-scoped lookup; a foreign id and a missing id are both 404. */
export async function findCase(
  db: Database,
  tenantId: string,
  id: string,
) {
  const [row] = await db
    .select()
    .from(cases)
    .where(and(eq(cases.id, id), eq(cases.tenantId, tenantId)))
    .limit(1);
  return row;
}

/** Dedupe target: same tenant, same query_hash, and not closed. */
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
    .orderBy(asc(cases.createdAt), asc(cases.id))
    .limit(1);
  return row;
}

export interface CreateCaseDeps {
  db: Database;
  services: ActionServices;
  fetchFn?: typeof fetch;
}

export interface CreateCaseCoreInput {
  query: string;
  title?: string;
  description?: string;
  severity?: CaseSeverity;
  source: CaseSource;
  signalType?: CaseSignalType;
  affectedPv?: number;
  symptomTags?: string[];
  reasons?: string[];
  variantId?: string;
  variantKey?: string;
  sourceRoundId?: string;
  experimentId?: string;
}

export interface CreateCaseResult {
  case: CaseDto;
  deduped: boolean;
}

/**
 * Shared case-creation path for `case.create` and the ingest pipeline: atomic
 * conditional-insert dedupe, the dedupe evidence event, and the best-effort
 * CASE_ENRICH trigger for a newly created case.
 */
export async function createCaseCore(
  deps: CreateCaseDeps,
  actor: Actor,
  input: CreateCaseCoreInput,
): Promise<CreateCaseResult> {
  const { db, services } = deps;
  const id = crypto.randomUUID();
  const queryHash = await computeQueryHash(input.query);
  const tagsJson =
    input.symptomTags === undefined || input.symptomTags.length === 0
      ? null
      : JSON.stringify(input.symptomTags);
  const reasonsJson =
    input.reasons === undefined || input.reasons.length === 0
      ? null
      : JSON.stringify(input.reasons);

  // Best-effort L2: a clustering failure must never fail the create.
  const assignCluster = async (
    caseId: string,
    query: string,
    signalType: CaseSignalType,
  ): Promise<string | null> => {
    try {
      return await assignClusterForCase(
        {
          db,
          services,
          ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
        },
        {
          tenantId: actor.tenantId,
          caseId,
          query,
          signalType,
        },
      );
    } catch (error) {
      console.error("createCaseCore: cluster assignment failed", error);
      return null;
    }
  };

  // Best-effort enrichment trigger: a missing binding or a send failure must
  // never turn a successful create into an error.
  const enqueueEnrich = async (caseId: string): Promise<void> => {
    if (services.enrichQueue === undefined) {
      console.warn(
        "createCaseCore: CASE_ENRICH binding missing; enrichment skipped",
      );
      return;
    }
    try {
      await services.enrichQueue.send({ caseId, tenantId: actor.tenantId });
    } catch (error) {
      console.error("createCaseCore: enrichment enqueue failed", error);
    }
  };

  // Dedupe is decided inside the write, so two concurrent creates cannot
  // both observe "no open case" and insert duplicates. A reopened case is
  // still open and therefore a valid dedupe target.
  const result = await db.runSql(sql`
    INSERT INTO cases (
      id, tenant_id, query, query_hash, title, description, source, severity,
      signal_type, affected_pv, occurrence_count, symptom_tags_json,
      reasons_json, variant_id, variant_key, source_round_id, experiment_id
    )
    SELECT ${id}, ${actor.tenantId}, ${input.query}, ${queryHash},
           ${input.title ?? null}, ${input.description ?? null}, ${input.source},
           ${input.severity ?? "medium"},
           ${input.signalType ?? "low_relevance"}, ${input.affectedPv ?? 0}, 1,
           ${tagsJson}, ${reasonsJson}, ${input.variantId ?? null},
           ${input.variantKey ?? null}, ${input.sourceRoundId ?? null},
           ${input.experimentId ?? null}
    WHERE NOT EXISTS (
      SELECT 1 FROM cases
      WHERE tenant_id = ${actor.tenantId}
        AND query_hash = ${queryHash}
    )
  `);

  if (result.changes > 0) {
    const row = await findCase(db, actor.tenantId, id);
    if (row === undefined) {
      throw new ActionError(500, "internal_server_error");
    }
    const created = serializeCase(row);
    await enqueueEnrich(created.id);
    const clusterId = await assignCluster(
      created.id,
      created.query,
      input.signalType ?? "low_relevance",
    );
    return {
      case: clusterId === null ? created : { ...created, clusterId },
      deduped: false,
    };
  }

  const existing = await findOpenCaseByHash(db, actor.tenantId, queryHash);
  if (existing === undefined) {
    // Only a closed case matches: reopen it as a recurrence instead of
    // creating a duplicate problem.
    const reopened = await reopenClosedCaseForHash(db, actor.tenantId, {
      queryHash,
      query: input.query,
      source: input.source,
      ...(input.signalType === undefined
        ? {}
        : { signalType: input.signalType }),
      severity: input.severity ?? "medium",
      affectedPv: input.affectedPv ?? 0,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.description === undefined
        ? {}
        : { description: input.description }),
      tags: input.symptomTags ?? [],
      reasons: input.reasons ?? [],
      ...(input.experimentId === undefined
        ? {}
        : { experimentId: input.experimentId }),
      ...(input.variantKey === undefined
        ? {}
        : { variantKey: input.variantKey }),
      ...(input.sourceRoundId === undefined
        ? {}
        : { roundId: input.sourceRoundId }),
    });
    if (reopened !== null) {
      const row = await findCase(db, actor.tenantId, reopened.caseId);
      if (row !== undefined) {
        const clusterId = await assignCluster(
          row.id,
          row.query,
          row.signalType,
        );
        const dto = serializeCase(row);
        return {
          case: clusterId === null ? dto : { ...dto, clusterId },
          deduped: true,
        };
      }
    }

    // The matching open case closed between the conditional insert and this
    // read; the caller's case is genuinely new.
    const now = new Date();
    await db.insert(cases).values({
      id,
      tenantId: actor.tenantId,
      query: input.query,
      queryHash,
      title: input.title,
      description: input.description,
      source: input.source,
      severity: input.severity,
      signalType: input.signalType ?? "low_relevance",
      affectedPv: input.affectedPv ?? 0,
      symptomTagsJson: tagsJson,
      reasonsJson,
      variantId: input.variantId ?? null,
      variantKey: input.variantKey ?? null,
      sourceRoundId: input.sourceRoundId ?? null,
      experimentId: input.experimentId ?? null,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
    const row = await findCase(db, actor.tenantId, id);
    if (row === undefined) {
      throw new ActionError(500, "internal_server_error");
    }
    const created = serializeCase(row);
    await enqueueEnrich(created.id);
    const clusterId = await assignCluster(
      created.id,
      created.query,
      input.signalType ?? "low_relevance",
    );
    return {
      case: clusterId === null ? created : { ...created, clusterId },
      deduped: false,
    };
  }

  const now = new Date();
  await db.unitOfWork((tx) => [
    tx.insert(caseEvents).values({
      id: crypto.randomUUID(),
      caseId: existing.id,
      ...eventActor(actor),
      kind: "evidence",
      payload: JSON.stringify({
        deduped: true,
        query: input.query,
        ...(input.variantId === undefined ? {} : { variantId: input.variantId }),
        ...(input.variantKey === undefined ? {} : { variantKey: input.variantKey }),
        ...(input.sourceRoundId === undefined
          ? {}
          : { roundId: input.sourceRoundId }),
        ...(input.experimentId === undefined
          ? {}
          : { experimentId: input.experimentId }),
      }),
      createdAt: now,
    }),
    tx
      .update(cases)
      .set({ updatedAt: now })
      .where(eq(cases.id, existing.id)),
  ]);

  const clusterId = await assignCluster(
    existing.id,
    existing.query,
    existing.signalType,
  );
  return {
    case: serializeCase({
      ...existing,
      updatedAt: now,
      ...(clusterId === null ? {} : { clusterId }),
    }),
    deduped: true,
  };
}

export const createCaseAction = defineAction<
  z.infer<typeof createInput>,
  CaseDto
>({
  name: "case.create",
  description:
    "Create a search bad case in the current tenant, optionally tagged with a variant.",
  input: createInput,
  permission: caseWritePermission,
  trustDefault: "auto",
  audit: {
    entity: "case",
    entityId: (out) => out.id,
  },
  handler: async (ctx, input) => {
    const { case: dto, deduped } = await createCaseCore(
      { db: ctx.db, services: ctx.services, fetchFn: ctx.fetchFn },
      ctx.actor,
      input,
    );
    // The action's external shape is unchanged: `deduped` only appears on a
    // dedupe hit, never as `false` on a fresh case.
    return deduped ? { ...dto, deduped: true } : dto;
  },
});

export const listCasesAction = defineAction<
  z.infer<typeof listInput>,
  CaseListOutput
>({
  name: "case.list",
  description: "List search bad cases in the current tenant.",
  input: listInput,
  permission: caseReadPermission,
  trustDefault: "auto",
  audit: { entity: "case" },
  handler: async (ctx, input) => {
    const conditions: SQL[] = [eq(cases.tenantId, ctx.actor.tenantId)];
    if (input.status !== undefined) {
      conditions.push(eq(cases.status, input.status));
    }
    if (input.source !== undefined) {
      conditions.push(eq(cases.source, input.source));
    }
    if (input.severity !== undefined) {
      conditions.push(eq(cases.severity, input.severity));
    }
    if (input.variantId !== undefined) {
      conditions.push(eq(cases.variantId, input.variantId));
    }
    if (input.variantKey !== undefined) {
      conditions.push(eq(cases.variantKey, input.variantKey));
    }
    if (input.clusterId !== undefined) {
      conditions.push(eq(cases.clusterId, input.clusterId));
    }
    if (input.assigneeId !== undefined) {
      conditions.push(eq(cases.assigneeId, input.assigneeId));
    }
    if (input.signalType !== undefined) {
      conditions.push(eq(cases.signalType, input.signalType));
    }
    if (input.cursor !== undefined) {
      const condition = cursorCondition(input.cursor);
      if (condition !== undefined) {
        conditions.push(condition);
      }
    }

    // One extra row tells us whether another page exists without a COUNT.
    const rows = await ctx.db
      .select()
      .from(cases)
      .where(and(...conditions))
      .orderBy(desc(cases.createdAt), desc(cases.id))
      .limit(CASE_PAGE_SIZE + 1);

    const page = rows.slice(0, CASE_PAGE_SIZE);
    const last = page[page.length - 1];

    return {
      rows: page.map((row) => serializeCase(row)),
      ...(rows.length > CASE_PAGE_SIZE && last !== undefined
        ? {
            nextCursor: `${Math.floor(last.createdAt.getTime() / 1_000)}:${last.id}`,
          }
        : {}),
    };
  },
});

export const getCaseAction = defineAction<z.infer<typeof getInput>, CaseDto>({
  name: "case.get",
  description: "Get one case with its timeline and current attribution.",
  input: getInput,
  permission: caseReadPermission,
  trustDefault: "auto",
  audit: { entity: "case", entityId: (out) => out.id },
  handler: async (ctx, input) => {
    const row = await findCase(ctx.db, ctx.actor.tenantId, input.id);
    if (row === undefined) {
      throw new ActionError(404, "not_found");
    }

    // rowid breaks same-second ties in insertion order.
    const events = await ctx.db
      .select()
      .from(caseEvents)
      .where(eq(caseEvents.caseId, row.id))
      .orderBy(asc(caseEvents.createdAt), sql`rowid asc`);

    let attribution: typeof attributions.$inferSelect | undefined;
    if (row.currentAttributionId !== null) {
      [attribution] = await ctx.db
        .select()
        .from(attributions)
        .where(
          and(
            eq(attributions.id, row.currentAttributionId),
            eq(attributions.caseId, row.id),
          ),
        )
        .limit(1);
    }

    // Pending proposals are independent of the current pointer: a newer
    // proposal may exist while an older attribution is still confirmed.
    const [pendingAttribution] = await ctx.db
      .select()
      .from(attributions)
      .where(
        and(
          eq(attributions.caseId, row.id),
          eq(attributions.status, "proposed"),
        ),
      )
      .orderBy(desc(attributions.createdAt), desc(attributions.id))
      .limit(1);

    // attribution_runs carries tenantId, so scope it directly (unlike
    // attributions, which is scoped through the case above).
    const [latestAttributionRun] = await ctx.db
      .select()
      .from(attributionRuns)
      .where(
        and(
          eq(attributionRuns.tenantId, ctx.actor.tenantId),
          eq(attributionRuns.caseId, row.id),
        ),
      )
      .orderBy(desc(attributionRuns.createdAt), sql`rowid desc`)
      .limit(1);

    return {
      ...serializeCase(
        row,
        events,
        attribution,
        pendingAttribution,
        latestAttributionRun,
      ),
      allowedTransitions: allowedTransitions(row.status),
      allowed_transitions: allowedTransitions(row.status),
    };
  },
});

/**
 * Assignee, severity, cluster and fix-link edits. `null` clears a nullable
 * field; an absent key leaves it untouched. The action never changes status
 * (that stays on `case.transition`).
 */
export const updateCaseAction = defineAction<
  z.infer<typeof updateInput>,
  CaseDto
>({
  name: "case.update",
  description:
    "Update a case's owner, severity, cluster or linked ruleset/experiment.",
  input: updateInput,
  permission: caseWritePermission,
  trustDefault: "auto",
  audit: { entity: "case", entityId: (out) => out.id },
  handler: async (ctx, input) => {
    const row = await findCase(ctx.db, ctx.actor.tenantId, input.id);
    if (row === undefined) throw new ActionError(404, "not_found");

    const changes: Record<string, unknown> = {};
    if (input.severity !== undefined) changes.severity = input.severity;
    if (input.assigneeId !== undefined) {
      if (input.assigneeId !== null) {
        await assertActiveAssignee(
          ctx.db,
          ctx.actor.tenantId,
          input.assigneeId,
        );
      }
      changes.assigneeId = input.assigneeId;
    }
    if (input.clusterId !== undefined) {
      if (input.clusterId !== null) {
        const cluster = await findCluster(
          ctx.db,
          ctx.actor.tenantId,
          input.clusterId,
        );
        if (cluster === undefined) {
          throw new ActionError(422, "invalid_params");
        }
      }
      changes.clusterId = input.clusterId;
    }
    if (input.linkedRulesetVersion !== undefined) {
      changes.linkedRulesetVersion = input.linkedRulesetVersion;
    }
    if (input.linkedExperimentId !== undefined) {
      changes.linkedExperimentId = input.linkedExperimentId;
    }

    if (Object.keys(changes).length === 0) {
      throw new ActionError(422, "invalid_params");
    }

    const now = new Date();
    await ctx.db
      .update(cases)
      .set({ ...changes, updatedAt: now })
      .where(eq(cases.id, row.id));

    if (input.clusterId !== undefined) {
      if (row.clusterId !== null) {
        await recomputeCluster(ctx.db, ctx.actor.tenantId, row.clusterId);
      }
      if (input.clusterId !== null) {
        await recomputeCluster(ctx.db, ctx.actor.tenantId, input.clusterId);
      }
    }

    const updated = await findCase(ctx.db, ctx.actor.tenantId, row.id);
    if (updated === undefined) {
      throw new ActionError(500, "internal_server_error");
    }
    const dto = serializeCase(updated);
    return {
      ...dto,
      allowedTransitions: allowedTransitions(updated.status),
      allowed_transitions: allowedTransitions(updated.status),
    };
  },
});

/**
 * Best-effort attribution trigger shared by `case.transition` (entering
 * triaged) and `attribution.run`. A missing binding or a send failure is
 * logged and reported, never turned into an action error.
 */
export async function enqueueAttribution(
  services: ActionServices,
  caseId: string,
  tenantId: string,
): Promise<boolean> {
  if (services.attributionQueue === undefined) {
    console.warn(
      "enqueueAttribution: CASE_ATTRIBUTION binding missing; run skipped",
    );
    return false;
  }
  try {
    await services.attributionQueue.send({
      kind: "case",
      caseId,
      tenantId,
    });
    return true;
  } catch (error) {
    console.error("enqueueAttribution: attribution enqueue failed", error);
    return false;
  }
}

/**
 * Shared by the `case.transition` action and the background agents. The core
 * never writes the audit entry: callers decide (dispatch for humans, explicit
 * `writeAuditLog` for system actors).
 */
export async function transitionCaseCore(
  deps: { db: Database; services: ActionServices },
  actor: Actor,
  id: string,
  to: CaseStatus,
): Promise<CaseDto> {
  const row = await findCase(deps.db, actor.tenantId, id);
  if (row === undefined) {
    throw new ActionError(404, "not_found");
  }

  try {
    assertTransition(row.status, to);
  } catch (error) {
    if (error instanceof InvalidTransition) {
      throw new ActionError(409, "invalid_transition");
    }
    throw error;
  }

  // closed → reopened is a recurrence (复发): the bug came back. The
  // increment rides along with the status update and timeline event.
  const isRecurrence = row.status === "closed" && to === "reopened";
  const recurrenceCount = isRecurrence
    ? row.recurrenceCount + 1
    : row.recurrenceCount;

  // `triaged ⟺ no current attribution`: entering triaged (from new or
  // reopened) clears the pinned attribution, which stays in history.
  const currentAttributionId = to === "triaged" ? null : row.currentAttributionId;

  const now = new Date();
  await deps.db.unitOfWork((tx) => [
    tx
      .update(cases)
      .set({
        status: to,
        ...(to === "triaged" ? { currentAttributionId: null } : {}),
        ...(isRecurrence ? { recurrenceCount } : {}),
        updatedAt: now,
      })
      .where(eq(cases.id, row.id)),
    tx.insert(caseEvents).values({
      id: crypto.randomUUID(),
      caseId: row.id,
      ...eventActor(actor),
      kind: "transition",
      fromStatus: row.status,
      toStatus: to,
      createdAt: now,
    }),
  ]);

  // The only automatic attribution trigger: entering triaged. Enqueue
  // failure never fails the transition the human just made.
  if (to === "triaged") {
    await enqueueAttribution(deps.services, row.id, actor.tenantId);
  }

  return serializeCase({
    ...row,
    status: to,
    currentAttributionId,
    recurrenceCount,
    updatedAt: now,
  });
}

export const transitionCaseAction = defineAction<
  z.infer<typeof transitionInput>,
  CaseDto
>({
  name: "case.transition",
  description: "Move a case to another status via the state machine.",
  input: transitionInput,
  permission: caseWritePermission,
  trustDefault: "auto",
  audit: { entity: "case", entityId: (out) => out.id },
  handler: (ctx, input) =>
    transitionCaseCore(
      { db: ctx.db, services: ctx.services },
      ctx.actor,
      input.id,
      input.to,
    ),
});
