import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { dispatchAction } from "../actions";
import { resolveActorFromRequest } from "../middleware/auth";
import type { Actor } from "../actions/types";
import { ActionError } from "../errors";
import { ingestBatchSchema, INGEST_LIMITS } from "../ingest/core";
import { type AppEnv, services } from "../runtime/context";
import { actionServices } from "../runtime/services";
import { resolveIngestTenant } from "../webhooks/resolve";

/** ActionError across duplicated bundles: fall back to the constructor name. */
function isActionError(error: unknown): error is ActionError {
  if (error instanceof ActionError) return true;
  return error instanceof Error && error.constructor.name === "ActionError";
}

function hmacActor(tenantId: string): Actor {
  return {
    type: "system",
    userId: null,
    tenantId,
    role: "member",
    authMethod: "system",
    scopes: ["*"],
  };
}

export const ingestRoutes = new Hono<AppEnv>();

/**
 * `POST /v1/ingest/badcases` (CONTRACTS.md §3.2). A scoped `cases:ingest`
 * bearer token or an HMAC signature over the raw body is required. The body is
 * read once as text so signature verification never re-serialises it.
 */
ingestRoutes.post("/badcases", async (c) => {
  try {
    const raw = await c.req.text();
    if (new TextEncoder().encode(raw).length > INGEST_LIMITS.maxBodyBytes) {
      throw new ActionError(413, "batch_too_large");
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ActionError(400, "invalid_params");
    }

    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new ActionError(422, "invalid_params");
    }
    const items = (body as { items?: unknown }).items;
    if (Array.isArray(items) && items.length > INGEST_LIMITS.maxItems) {
      throw new ActionError(413, "batch_too_large");
    }

    const authorization = c.req.header("authorization");
    let actor: Actor;
    if (authorization?.toLowerCase().startsWith("bearer ")) {
      const resolved = await resolveActorFromRequest(c);
      if (resolved === null) {
        return c.json({ error: "unauthorized" }, 401);
      }
      actor = resolved;
    } else {
      const signature = c.req.header("x-searchlab-signature");
      if (signature === undefined) {
        return c.json({ error: "unauthorized" }, 401);
      }
      const tenant = await resolveIngestTenant(
        services(c).db,
        actionServices(services(c)),
        raw,
        signature,
      );
      if (tenant.status === "ambiguous") {
        return c.json({ error: "ambiguous_link" }, 409);
      }
      if (tenant.status !== "ok") {
        return c.json({ error: "invalid_signature" }, 401);
      }
      actor = hmacActor(tenant.tenantId);
    }

    const traceHeader = c.req.header("x-searchlab-trace-id");
    const parsed = ingestBatchSchema.safeParse({
      ...(body as Record<string, unknown>),
      ...(traceHeader === undefined ? {} : { trace_id: traceHeader }),
    });
    if (!parsed.success) {
      throw new ActionError(422, "invalid_params", parsed.error.issues);
    }

    const s = services(c);
    const result = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "case.ingest",
      parsed.data,
    );
    return c.json(result, 200);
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
