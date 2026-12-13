import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { dispatchAction } from "../actions";
import type { Actor } from "../actions/types";
import type { CaseSeverity } from "../db/schema";
import { writeAuditLog } from "../audit/log";
import { sha256Hex } from "../domain/query-hash";
import { ActionError } from "../errors";
import { findDelivery, recordDelivery } from "../ingest/deliveries";
import { requireAuth } from "../middleware/auth";
import { syncQueryJudgeRound } from "../qj/sync";
import { type AppEnv, services } from "../runtime/context";
import { actionServices } from "../runtime/services";
import { resolveQueryJudgeTenant } from "../webhooks/resolve";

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
    const raw = await c.req.text();
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ActionError(400, "invalid_params");
    }

    const deliveryId =
      c.req.header("x-qj-delivery-id") ??
      c.req.header("x-searchlab-delivery-id");
    if (deliveryId === undefined || deliveryId.trim() === "") {
      throw new ActionError(400, "missing_delivery_id");
    }

    const signature =
      c.req.header("x-qj-signature") ??
      c.req.header("x-searchlab-signature");
    if (signature === undefined) {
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
      signature,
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
