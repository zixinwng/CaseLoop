import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { dispatchAction } from "../actions";
import { ActionError } from "../errors";
import { requireAuth } from "../middleware/auth";
import { tenantScope } from "../middleware/tenant";
import { type AppEnv, services } from "../runtime/context";
import { actionServices } from "../runtime/services";

/** ActionError across duplicated bundles: fall back to the constructor name. */
function isActionError(error: unknown): error is ActionError {
  if (error instanceof ActionError) return true;
  return error instanceof Error && error.constructor.name === "ActionError";
}

function errorResponse(c: Context<AppEnv>, error: ActionError): Response {
  return c.json(
    {
      error: error.code,
      ...(error.issues === undefined ? {} : { issues: error.issues }),
    },
    error.status as ContentfulStatusCode,
  );
}

async function jsonBody(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ActionError(400, "invalid_params");
  }
}

export const clusterRoutes = new Hono<AppEnv>();

/** `GET /v1/clusters` (CONTRACTS §3.3, design D10). */
clusterRoutes.get("/", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

  try {
    const limit = c.req.query("limit");
    const input: Record<string, unknown> = {};
    for (const key of [
      "status",
      "root_cause_category",
      "signal_bucket",
      "source",
      "assignee_id",
      "q",
      "attention",
      "sort",
      "cursor",
    ] as const) {
      const value = c.req.query(key);
      if (value !== undefined) input[key] = value;
    }
    if (limit !== undefined) input.limit = Number(limit);

    const s = services(c);
    const output = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "cluster.list",
      input,
    );
    return c.json(output);
  } catch (error) {
    if (isActionError(error)) return errorResponse(c, error);
    throw error;
  }
});

/** `POST /v1/clusters/merge` */
clusterRoutes.post("/merge", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

  try {
    const body = await jsonBody(c);
    const s = services(c);
    const output = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "cluster.merge",
      body,
    );
    return c.json(output);
  } catch (error) {
    if (isActionError(error)) return errorResponse(c, error);
    throw error;
  }
});

/** `GET /v1/clusters/:cluster_id` */
clusterRoutes.get("/:cluster_id", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

  try {
    const s = services(c);
    const output = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "cluster.get",
      { cluster_id: c.req.param("cluster_id") },
    );
    return c.json(output);
  } catch (error) {
    if (isActionError(error)) return errorResponse(c, error);
    throw error;
  }
});

/** `PATCH /v1/clusters/:cluster_id` */
clusterRoutes.patch("/:cluster_id", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

  try {
    const body = await jsonBody(c);
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new ActionError(400, "invalid_params");
    }
    const s = services(c);
    const output = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "cluster.update",
      { ...body, cluster_id: c.req.param("cluster_id") },
    );
    return c.json(output);
  } catch (error) {
    if (isActionError(error)) return errorResponse(c, error);
    throw error;
  }
});

/** `POST /v1/clusters/:cluster_id/split` */
clusterRoutes.post("/:cluster_id/split", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

  try {
    const body = await jsonBody(c);
    const s = services(c);
    const output = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "cluster.split",
      {
        ...(body as Record<string, unknown>),
        cluster_id: c.req.param("cluster_id"),
      },
    );
    return c.json(output);
  } catch (error) {
    if (isActionError(error)) return errorResponse(c, error);
    throw error;
  }
});

/** `POST /v1/clusters/:cluster_id/attribution` (forced L3 pass) */
clusterRoutes.post(
  "/:cluster_id/attribution",
  requireAuth,
  tenantScope,
  async (c) => {
    const actor = c.get("actor");
    if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

    try {
      const s = services(c);
      const output = (await dispatchAction(
        {
          db: s.db,
          services: actionServices(s),
          passwords: s.passwords,
          fetchFn: s.fetchFn,
        },
        actor,
        "cluster.runAttribution",
        { cluster_id: c.req.param("cluster_id") },
      )) as { enqueued: boolean };
      return c.json(output, output.enqueued ? 202 : 200);
    } catch (error) {
      if (isActionError(error)) return errorResponse(c, error);
      throw error;
    }
  },
);

/** `POST /v1/clusters/:cluster_id/push` (signed RulePilot handoff) */
clusterRoutes.post("/:cluster_id/push", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

  try {
    const idempotencyKey = c.req.header("Idempotency-Key");
    const s = services(c);
    const output = await dispatchAction(
      {
        db: s.db,
        services: actionServices(s),
        passwords: s.passwords,
        fetchFn: s.fetchFn,
      },
      actor,
      "cluster.pushToRulePilot",
      {
        cluster_id: c.req.param("cluster_id"),
        ...(idempotencyKey === undefined ? {} : { idempotency_key: idempotencyKey }),
      },
    );
    return c.json(output, 202);
  } catch (error) {
    if (isActionError(error)) return errorResponse(c, error);
    throw error;
  }
});

/** `POST /v1/clusters/:cluster_id/recluster` */
clusterRoutes.post(
  "/:cluster_id/recluster",
  requireAuth,
  tenantScope,
  async (c) => {
    const actor = c.get("actor");
    if (actor === undefined) return c.json({ error: "unauthorized" }, 401);

    try {
      const s = services(c);
      const output = await dispatchAction(
        {
          db: s.db,
          services: actionServices(s),
          passwords: s.passwords,
          fetchFn: s.fetchFn,
        },
        actor,
        "cluster.recluster",
        { cluster_id: c.req.param("cluster_id") },
      );
      return c.json(output);
    } catch (error) {
      if (isActionError(error)) return errorResponse(c, error);
      throw error;
    }
  },
);
