import { and, eq, inArray, or } from "drizzle-orm";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { dispatchAction } from "../actions";
import type { Actor } from "../actions/types";
import { writeAuditLog } from "../audit/log";
import {
  caseEvents,
  cases,
  problemClusters,
  sisterLinks,
  webhookDeliveries,
  type CaseSeverity,
  type CaseStatus,
  type ClusterStatus,
} from "../db/schema";
import { sha256Hex } from "../domain/query-hash";
import { RULESET_VERSION_PATTERN } from "../domain/linkage";
import { ActionError } from "../errors";
import { findDelivery, recordDelivery } from "../ingest/deliveries";
import { requireAuth } from "../middleware/auth";
import { syncQueryJudgeRound } from "../qj/sync";
import { type AppEnv, services } from "../runtime/context";
import { actionServices } from "../runtime/services";
import { sanitizeError } from "../runtime/errors";
import type { Database, DatabaseBatch } from "../db/database";
import {
  resolveQueryJudgeTenant,
  resolveRulePilotTenant,
  resolveTrafficLabTenant,
} from "../webhooks/resolve";
import {
  readWebhookHeaders,
  requireDeliveryId,
  type WebhookProvider,
} from "../webhooks/verify";

// Mirrors case.create's query/description/severity/variant inputs, minus title
// and source: a legacy report is mapped to source="feedback".
const CASE_SEVERITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const satisfies readonly CaseSeverity[];

const reportInput = z.object({
  query: z.string().trim().min(1).max(500),
  description: z.string().optional(),
  severity: z.enum(CASE_SEVERITIES).optional(),
  variantId: z.string().trim().min(1).max(200).optional(),
  variantKey: z.string().trim().min(1).max(200).optional(),
});

const roundCompletedInput = z
  .object({
    event: z.literal("round.completed"),
    project_id: z.string().trim().min(1).max(200),
    round_id: z.string().trim().min(1).max(200),
    completed_at: z.string().optional(),
    low_score_max_score: z.number().positive().optional(),
    low_score_query_count: z.number().int().min(0).optional(),
  })
  .passthrough();

const eventEnvelope = z
  .object({ event: z.string().trim().min(1).max(100) })
  .passthrough();

const rulePilotEventInput = z
  .object({
    event: z.enum(["ruleset.published", "ruleset.rolled_back"]),
    ruleset_id: z.string().trim().min(1).max(200).optional(),
    ruleset_version: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(RULESET_VERSION_PATTERN),
    target: z.string().trim().max(200).optional(),
    cluster_ids: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
    case_ids: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
    published_at: z.string().max(100).optional(),
  })
  .passthrough();

const trafficLabEventInput = z
  .object({
    event: z.literal("experiment.concluded"),
    experiment_id: z.string().trim().min(1).max(200),
    experiment_name: z.string().max(500).optional(),
    status: z.string().max(100).optional(),
    decision: z.enum([
      "rollout",
      "rollback",
      "extend",
      "investigate",
      "investigate_relevance",
    ]),
    variant_key: z.string().trim().min(1).max(200).optional(),
    ruleset_version: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(RULESET_VERSION_PATTERN)
      .optional(),
    reason: z.string().max(2_000).optional(),
    config_version: z.number().int().optional(),
    human_confirmed: z.boolean(),
    concluded_at: z.string().max(100).optional(),
  })
  .passthrough();

type RulePilotEvent = z.infer<typeof rulePilotEventInput>;
type TrafficLabEvent = z.infer<typeof trafficLabEventInput>;

function systemActor(tenantId: string): Actor {
  return {
    type: "system",
    userId: null,
    tenantId,
    role: "member",
    authMethod: "system",
    scopes: ["*"],
  };
}

/** ActionError across duplicated bundles: fall back to the constructor name. */
function isActionError(error: unknown): error is ActionError {
  if (error instanceof ActionError) return true;
  return error instanceof Error && error.constructor.name === "ActionError";
}

function jsonError(
  c: {
    json: (body: unknown, status: ContentfulStatusCode) => Response;
  },
  error: ActionError,
): Response {
  return c.json(
    {
      error: error.code,
      ...(error.issues === undefined ? {} : { issues: error.issues }),
    },
    error.status as ContentfulStatusCode,
  );
}

const HEADER_NAMES = [
  "x-searchlab-signature",
  "x-searchlab-delivery-id",
  "x-searchlab-event",
  "x-qj-signature",
  "x-qj-delivery-id",
  "x-qj-event",
  "x-trafficlab-signature",
  "x-trafficlab-delivery-id",
  "x-trafficlab-event",
] as const;

function headerRecord(
  getHeader: (name: string) => string | undefined,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const name of HEADER_NAMES) out[name] = getHeader(name);
  return out;
}

async function readRawJson(c: {
  req: { text: () => Promise<string> };
}): Promise<{ raw: string; body: unknown }> {
  const raw = await c.req.text();
  try {
    return { raw, body: JSON.parse(raw) as unknown };
  } catch {
    throw new ActionError(400, "invalid_params");
  }
}

interface SignedRequest {
  raw: string;
  body: unknown;
  deliveryId: string;
  event: string | undefined;
  tenantId: string;
  linkId: string;
  payloadHash: string;
}

/**
 * Shared signed-webhook preflight: raw body → header requirement → tenant
 * resolution by signature → duplicate/payload-mismatch classification.
 * Returns null when the delivery was already handled (a Response is sent).
 */
async function preflight(
  c: {
    req: {
      text: () => Promise<string>;
      header: (name: string) => string | undefined;
    };
    json: (body: unknown, status: ContentfulStatusCode) => Response;
  },
  db: Database,
  provider: WebhookProvider,
  resolve: (
    raw: string,
    signature: string,
  ) => Promise<
    | { status: "ok"; tenantId: string; linkId: string }
    | { status: "none" }
    | { status: "ambiguous" }
  >,
): Promise<
  | { kind: "ok"; request: SignedRequest }
  | { kind: "responded"; response: Response }
> {
  const { raw, body } = await readRawJson(c);
  const headers = readWebhookHeaders(provider, headerRecord((name) => c.req.header(name)));
  const deliveryId = requireDeliveryId(headers.deliveryId, provider);
  if (headers.signature === undefined) {
    throw new ActionError(401, "invalid_signature");
  }

  const tenant = await resolve(raw, headers.signature);
  if (tenant.status === "ambiguous") {
    return { kind: "responded", response: c.json({ error: "ambiguous_link" }, 409) };
  }
  if (tenant.status !== "ok") {
    return {
      kind: "responded",
      response: c.json({ error: "invalid_signature" }, 401),
    };
  }

  const payloadHash = await sha256Hex(raw);
  const existing = await findDelivery(db, {
    tenantId: tenant.tenantId,
    provider,
    deliveryId,
  });
  if (existing !== undefined) {
    if (existing.payloadHash !== payloadHash) {
      return {
        kind: "responded",
        response: c.json({ error: "payload_mismatch" }, 409),
      };
    }
    return {
      kind: "responded",
      response: c.json({ duplicate: true }, 200),
    };
  }

  return {
    kind: "ok",
    request: {
      raw,
      body,
      deliveryId,
      event: headers.event,
      tenantId: tenant.tenantId,
      linkId: tenant.linkId,
      payloadHash,
    },
  };
}

export const webhookRoutes = new Hono<AppEnv>();

/**
 * Inbound report webhook. This is a thin wrapper over the command layer: the
 * actor (and therefore the tenant) comes from the credential, never the body,
 * and scope/trust enforcement happens inside dispatchAction.
 */
webhookRoutes.post("/report", requireAuth, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) {
    return c.json({ error: "unauthorized" }, 401);
  }

  try {
    // A malformed body is a client error, not an internal one: map the
    // SyntaxError to the bridge's 400 invalid_params envelope.
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ActionError(400, "invalid_params");
    }

    const parsed = reportInput.safeParse(body);
    if (!parsed.success) {
      throw new ActionError(400, "invalid_params", parsed.error.issues);
    }

    const s = services(c);
    const created = (await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "case.create",
      { ...parsed.data, source: "feedback" },
    )) as { id: string; deduped?: true };

    return c.json(
      {
        caseId: created.id,
        ...(created.deduped === true ? { deduped: true } : {}),
      },
      201,
    );
  } catch (error) {
    if (isActionError(error)) {
      return c.json(
        {
          error: error.code,
          ...(error.issues === undefined ? {} : { issues: error.issues }),
        },
        error.status as ContentfulStatusCode,
      );
    }
    throw error;
  }
});

/**
 * QueryJudge `round.completed` notification (CONTRACTS §3.1). The raw body is
 * verified before any side effect; the delivery id makes retries idempotent.
 * Without a CASE_INGEST binding the pull runs synchronously.
 */
webhookRoutes.post("/queryjudge", async (c) => {
  try {
    const { raw, body } = await readRawJson(c);
    const headers = readWebhookHeaders(
      "queryjudge",
      headerRecord((name) => c.req.header(name)),
    );
    const deliveryId = requireDeliveryId(headers.deliveryId, "queryjudge");
    if (headers.signature === undefined) {
      throw new ActionError(401, "invalid_signature");
    }

    const parsed = roundCompletedInput.safeParse(body);
    if (!parsed.success) {
      throw new ActionError(422, "invalid_params", parsed.error.issues);
    }

    const s = services(c);
    const tenant = await resolveQueryJudgeTenant(
      s.db,
      actionServices(s),
      raw,
      headers.signature,
      parsed.data.project_id,
    );
    if (tenant.status === "ambiguous") {
      return c.json({ error: "ambiguous_link" }, 409);
    }
    if (tenant.status !== "ok") {
      return c.json({ error: "invalid_signature" }, 401);
    }

    const payloadHash = await sha256Hex(raw);
    const existing = await findDelivery(s.db, {
      tenantId: tenant.tenantId,
      provider: "queryjudge",
      deliveryId,
    });
    if (existing !== undefined) {
      if (existing.payloadHash !== payloadHash) {
        return c.json({ error: "payload_mismatch" }, 409);
      }
      return c.json({ duplicate: true }, 200);
    }

    const message = {
      tenantId: tenant.tenantId,
      roundId: parsed.data.round_id,
      ...(parsed.data.low_score_max_score === undefined
        ? {}
        : { maxScore: parsed.data.low_score_max_score }),
      projectId: parsed.data.project_id,
    };

    let enqueued = false;
    const queue = s.queues.ingest;
    if (queue !== undefined) {
      try {
        await queue.send(message);
        enqueued = true;
      } catch (error) {
        console.error("queryjudge webhook: ingest enqueue failed", error);
      }
    }

    if (!enqueued) {
      try {
        await syncQueryJudgeRound(
          { db: s.db, services: actionServices(s), fetchFn: s.fetchFn },
          systemActor(tenant.tenantId),
          {
            round_id: parsed.data.round_id,
            ...(parsed.data.low_score_max_score === undefined
              ? {}
              : { max_score: parsed.data.low_score_max_score }),
            project_id: parsed.data.project_id,
          },
        );
      } catch {
        return c.json({ error: "ingest_unavailable" }, 503);
      }
    }

    await recordDelivery(s.db, {
      tenantId: tenant.tenantId,
      provider: "queryjudge",
      deliveryId,
      eventType: "round.completed",
      payloadHash,
    });
    await writeAuditLog(s.db, {
      tenantId: tenant.tenantId,
      userId: null,
      action: "webhook.queryjudge",
      entity: "integration",
      entityId: parsed.data.round_id,
      detail: {
        deliveryId,
        projectId: parsed.data.project_id,
        maxScore: parsed.data.low_score_max_score ?? null,
        enqueued,
      },
    });

    return c.json({ accepted: true }, 202);
  } catch (error) {
    if (isActionError(error)) return jsonError(c, error);
    throw error;
  }
});

/** Loads the tenant's clusters and the union of member/explicit Cases. */
async function loadRulePilotTargets(
  db: Database,
  tenantId: string,
  input: RulePilotEvent,
): Promise<{
  clusters: (typeof problemClusters.$inferSelect)[];
  cases: (typeof cases.$inferSelect)[];
}> {
  const clusterIds = [...new Set(input.cluster_ids)];
  const clusters =
    clusterIds.length === 0
      ? []
      : await db
          .select()
          .from(problemClusters)
          .where(
            and(
              eq(problemClusters.tenantId, tenantId),
              inArray(problemClusters.id, clusterIds),
            ),
          );

  const foundClusterIds = clusters.map((cluster) => cluster.id);
  const caseMap = new Map<string, typeof cases.$inferSelect>();

  if (foundClusterIds.length > 0) {
    const members = await db
      .select()
      .from(cases)
      .where(
        and(
          eq(cases.tenantId, tenantId),
          inArray(cases.clusterId, foundClusterIds),
        ),
      );
    for (const row of members) caseMap.set(row.id, row);
  }

  const explicitIds = [...new Set(input.case_ids)];
  if (explicitIds.length > 0) {
    const explicit = await db
      .select()
      .from(cases)
      .where(and(eq(cases.tenantId, tenantId), inArray(cases.id, explicitIds)));
    for (const row of explicit) caseMap.set(row.id, row);
  }

  // A rollback without ids addresses every Case linked to the version.
  if (input.cluster_ids.length === 0 && input.case_ids.length === 0) {
    const linked = await db
      .select()
      .from(cases)
      .where(
        and(
          eq(cases.tenantId, tenantId),
          eq(cases.linkedRulesetVersion, input.ruleset_version),
        ),
      );
    for (const row of linked) caseMap.set(row.id, row);
  }

  return { clusters, cases: [...caseMap.values()] };
}

interface RulePilotOutcome {
  affectedClusterIds: string[];
  affectedCaseIds: string[];
}

interface DeliveryStamp {
  deliveryId: string;
  eventType: string;
  payloadHash: string;
}

function deliveryRow(
  tenantId: string,
  provider: "rulepilot" | "trafficlab",
  delivery: DeliveryStamp,
  now: Date,
) {
  return {
    tenantId,
    provider,
    deliveryId: delivery.deliveryId,
    eventType: delivery.eventType,
    payloadHash: delivery.payloadHash,
    processedAt: now,
  } as const;
}

async function applyRulePilotEvent(
  db: Database,
  tenantId: string,
  input: RulePilotEvent,
  delivery: DeliveryStamp,
): Promise<RulePilotOutcome> {
  const { clusters, cases: targetCases } = await loadRulePilotTargets(
    db,
    tenantId,
    input,
  );
  const now = new Date();
  const published = input.event === "ruleset.published";
  const affectedCaseIds: string[] = [];

  const build = (
    tx: Parameters<Parameters<typeof db.unitOfWork>[0]>[0],
  ): DatabaseBatch[] => {
    const batch: DatabaseBatch[] = [];
    for (const cluster of clusters) {
      const nextStatus: ClusterStatus =
        published &&
        (cluster.status === "open" || cluster.status === "attributed")
          ? "fixing"
          : !published &&
              (cluster.status === "fixing" || cluster.status === "verified")
            ? "attributed"
            : cluster.status;
      batch.push(
        tx
          .update(problemClusters)
          .set({
            ...(published
              ? { linkedRulesetVersion: input.ruleset_version }
              : {}),
            status: nextStatus,
            updatedAt: now,
          })
          .where(eq(problemClusters.id, cluster.id)),
      );
    }

    for (const row of targetCases) {
      let nextStatus: CaseStatus = row.status;
      if (published && row.status === "attributed") nextStatus = "fixing";
      if (!published && (row.status === "fixing" || row.status === "verified")) {
        nextStatus = "attributed";
      }
      affectedCaseIds.push(row.id);
      batch.push(
        tx
          .update(cases)
          .set({
            ...(published
              ? { linkedRulesetVersion: input.ruleset_version }
              : {}),
            status: nextStatus,
            updatedAt: now,
          })
          .where(eq(cases.id, row.id)),
      );
      if (nextStatus !== row.status) {
        batch.push(
          tx.insert(caseEvents).values({
            id: crypto.randomUUID(),
            caseId: row.id,
            actorType: "system",
            actorId: null,
            kind: "transition",
            fromStatus: row.status,
            toStatus: nextStatus,
            payload: JSON.stringify({
              type: published ? "ruleset_published" : "ruleset_rolled_back",
              rulesetVersion: input.ruleset_version,
              delivery: "rulepilot",
            }),
            createdAt: now,
          }),
        );
      }
    }
    batch.push(
      tx
        .insert(webhookDeliveries)
        .values(deliveryRow(tenantId, "rulepilot", delivery, now)),
    );
    return batch;
  };

  await db.unitOfWork((tx) => build(tx));

  return {
    affectedClusterIds: clusters.map((cluster) => cluster.id),
    affectedCaseIds,
  };
}

/**
 * RulePilot ruleset lifecycle (CONTRACTS §3.3). Published links and advances
 * clusters/Cases to `fixing`; rollback returns them to `attributed` while the
 * linked version stays for traceability. State writes and the delivery row are
 * committed in one transaction.
 */
webhookRoutes.post("/rulepilot", async (c) => {
  try {
    const s = services(c);
    const pre = await preflight(
      c,
      s.db,
      "rulepilot",
      (raw, signature) =>
        resolveRulePilotTenant(s.db, actionServices(s), raw, signature),
    );
    if (pre.kind === "responded") return pre.response;
    const request = pre.request;

    const envelope = eventEnvelope.safeParse(request.body);
    if (!envelope.success) {
      throw new ActionError(422, "invalid_params", envelope.error.issues);
    }
    const event = request.event ?? envelope.data.event;
    if (
      event !== "ruleset.published" &&
      event !== "ruleset.rolled_back"
    ) {
      await recordDelivery(s.db, {
        tenantId: request.tenantId,
        provider: "rulepilot",
        deliveryId: request.deliveryId,
        eventType: event,
        payloadHash: request.payloadHash,
      });
      return c.json({ ignored: true }, 200);
    }

    const parsed = rulePilotEventInput.safeParse({
      ...(request.body as Record<string, unknown>),
      event,
    });
    if (!parsed.success) {
      throw new ActionError(422, "invalid_params", parsed.error.issues);
    }

    const outcome = await applyRulePilotEvent(
      s.db,
      request.tenantId,
      parsed.data,
      {
        deliveryId: request.deliveryId,
        eventType: parsed.data.event,
        payloadHash: request.payloadHash,
      },
    );

    await writeAuditLog(s.db, {
      tenantId: request.tenantId,
      userId: null,
      action: "webhook.rulepilot",
      entity: "integration",
      entityId: parsed.data.ruleset_id ?? parsed.data.ruleset_version,
      detail: {
        deliveryId: request.deliveryId,
        event: parsed.data.event,
        rulesetVersion: parsed.data.ruleset_version,
        target: parsed.data.target ?? null,
        clusterIds: outcome.affectedClusterIds,
        caseIds: outcome.affectedCaseIds,
      },
    });

    return c.json({ accepted: true }, 200);
  } catch (error) {
    if (isActionError(error)) return jsonError(c, error);
    // A pre-commit failure must not report success; the sender may retry and
    // the delivery row was never committed.
    console.error(sanitizeError(error));
    return c.json({ error: "processing_failed" }, 503);
  }
});

function linkConfig(raw: string | null): Record<string, unknown> {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

interface TrafficLabOutcome {
  affectedClusterIds: string[];
  affectedCaseIds: string[];
  ignored: boolean;
}

async function applyTrafficLabEvent(
  db: Database,
  tenantId: string,
  input: TrafficLabEvent,
  config: Record<string, unknown>,
  delivery: DeliveryStamp,
): Promise<TrafficLabOutcome> {
  const terminal = input.decision === "rollout" || input.decision === "rollback";
  const now = new Date();
  if (!terminal || input.human_confirmed !== true) {
    await db.insert(webhookDeliveries).values(
      deliveryRow(tenantId, "trafficlab", delivery, now),
    );
    return { affectedClusterIds: [], affectedCaseIds: [], ignored: true };
  }

  const version = input.ruleset_version;
  const caseCondition =
    version === undefined
      ? eq(cases.linkedExperimentId, input.experiment_id)
      : or(
          eq(cases.linkedExperimentId, input.experiment_id),
          eq(cases.linkedRulesetVersion, version),
        )!;
  const clusterCondition =
    version === undefined
      ? eq(problemClusters.linkedExperimentId, input.experiment_id)
      : or(
          eq(problemClusters.linkedExperimentId, input.experiment_id),
          eq(problemClusters.linkedRulesetVersion, version),
        )!;

  const [experimentCases, experimentClusters] = await Promise.all([
    db
      .select()
      .from(cases)
      .where(and(eq(cases.tenantId, tenantId), caseCondition)),
    db
      .select()
      .from(problemClusters)
      .where(and(eq(problemClusters.tenantId, tenantId), clusterCondition)),
  ]);

  const caseMap = new Map<string, typeof cases.$inferSelect>();
  for (const row of experimentCases) caseMap.set(row.id, row);
  const clusterMap = new Map<string, typeof problemClusters.$inferSelect>();
  for (const row of experimentClusters) clusterMap.set(row.id, row);

  const rollout = input.decision === "rollout";
  const autoClose = config.auto_close_verified === true;
  const caseTarget: CaseStatus = rollout
    ? autoClose
      ? "closed"
      : "verified"
    : "attributed";
  const clusterTarget: ClusterStatus = rollout
    ? autoClose
      ? "closed"
      : "verified"
    : "attributed";
  const affectedCaseIds: string[] = [];

  await db.unitOfWork((tx) => {
    const batch = [];
    for (const row of caseMap.values()) {
      affectedCaseIds.push(row.id);
      batch.push(
        tx
          .update(cases)
          .set({ status: caseTarget, updatedAt: now })
          .where(eq(cases.id, row.id)),
      );
      if (row.status !== caseTarget) {
        batch.push(
          tx.insert(caseEvents).values({
            id: crypto.randomUUID(),
            caseId: row.id,
            actorType: "system",
            actorId: null,
            kind: "transition",
            fromStatus: row.status,
            toStatus: caseTarget,
            payload: JSON.stringify({
              type: rollout ? "experiment_verified" : "experiment_rollback",
              experimentId: input.experiment_id,
              decision: input.decision,
              ...(version === undefined ? {} : { rulesetVersion: version }),
            }),
            createdAt: now,
          }),
        );
      }
    }
    for (const row of clusterMap.values()) {
      batch.push(
        tx
          .update(problemClusters)
          .set({ status: clusterTarget, updatedAt: now })
          .where(eq(problemClusters.id, row.id)),
      );
    }
    batch.push(
      tx
        .insert(webhookDeliveries)
        .values(deliveryRow(tenantId, "trafficlab", delivery, now)),
    );
    return batch;
  });

  return {
    affectedClusterIds: [...clusterMap.keys()],
    affectedCaseIds,
    ignored: false,
  };
}

/**
 * TrafficLab `experiment.concluded` (CONTRACTS §3.6). Only a human-confirmed
 * rollout/rollback changes status; other conclusions are recorded (and audited
 * when the link subscribes to `all_decisions`).
 */
webhookRoutes.post("/trafficlab", async (c) => {
  try {
    const s = services(c);
    const pre = await preflight(
      c,
      s.db,
      "trafficlab",
      (raw, signature) =>
        resolveTrafficLabTenant(s.db, actionServices(s), raw, signature),
    );
    if (pre.kind === "responded") return pre.response;
    const request = pre.request;

    const envelope = eventEnvelope.safeParse(request.body);
    if (!envelope.success) {
      throw new ActionError(422, "invalid_params", envelope.error.issues);
    }
    const event = request.event ?? envelope.data.event;
    if (event !== "experiment.concluded") {
      await recordDelivery(s.db, {
        tenantId: request.tenantId,
        provider: "trafficlab",
        deliveryId: request.deliveryId,
        eventType: event,
        payloadHash: request.payloadHash,
      });
      return c.json({ ignored: true }, 200);
    }

    const parsed = trafficLabEventInput.safeParse(request.body);
    if (!parsed.success) {
      throw new ActionError(422, "invalid_params", parsed.error.issues);
    }

    const [link] = await s.db
      .select()
      .from(sisterLinks)
      .where(eq(sisterLinks.id, request.linkId))
      .limit(1);
    const config = linkConfig(link?.configJson ?? null);

    const outcome = await applyTrafficLabEvent(
      s.db,
      request.tenantId,
      parsed.data,
      config,
      {
        deliveryId: request.deliveryId,
        eventType: parsed.data.event,
        payloadHash: request.payloadHash,
      },
    );

    await writeAuditLog(s.db, {
      tenantId: request.tenantId,
      userId: null,
      action: "webhook.trafficlab",
      entity: "integration",
      entityId: parsed.data.experiment_id,
      detail: {
        deliveryId: request.deliveryId,
        decision: parsed.data.decision,
        humanConfirmed: parsed.data.human_confirmed,
        rulesetVersion: parsed.data.ruleset_version ?? null,
        ignored: outcome.ignored,
        clusterIds: outcome.affectedClusterIds,
        caseIds: outcome.affectedCaseIds,
      },
    });

    return c.json(
      outcome.ignored ? { accepted: true, ignored: true } : { accepted: true },
      200,
    );
  } catch (error) {
    if (isActionError(error)) return jsonError(c, error);
    console.error(sanitizeError(error));
    return c.json({ error: "processing_failed" }, 503);
  }
});
