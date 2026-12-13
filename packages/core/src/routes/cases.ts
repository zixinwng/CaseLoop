import { Hono } from "hono";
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

export const caseRoutes = new Hono<AppEnv>();

/** `GET /v1/cases/:id` — Case detail with `allowed_transitions[]`. */
caseRoutes.get("/:id", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) {
    return c.json({ error: "unauthorized" }, 401);
  }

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
      "case.get",
      { id: c.req.param("id") },
    );
    return c.json(output);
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

const PATCH_FIELD_MAP = {
  assignee_id: "assigneeId",
  severity: "severity",
  cluster_id: "clusterId",
  linked_ruleset_version: "linkedRulesetVersion",
  linked_experiment_id: "linkedExperimentId",
} as const;

/**
 * `PATCH /v1/cases/:id` — the REST contract is `snake_case`; the Action layer
 * keeps its existing `camelCase` field names (design D9).
 */
caseRoutes.patch("/:id", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) {
    return c.json({ error: "unauthorized" }, 401);
  }

  try {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ActionError(400, "invalid_params");
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new ActionError(400, "invalid_params");
    }

    const record = body as Record<string, unknown>;
    const input: Record<string, unknown> = { id: c.req.param("id") };
    for (const [snake, camel] of Object.entries(PATCH_FIELD_MAP)) {
      if (snake in record) input[camel] = record[snake];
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
      "case.update",
      input,
    );
    return c.json(output);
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

/** `POST /v1/cases/import` (CSV / JSONL with `dry_run`). */
caseRoutes.post("/import", requireAuth, tenantScope, async (c) => {
  const actor = c.get("actor");
  if (actor === undefined) {
    return c.json({ error: "unauthorized" }, 401);
  }

  try {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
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
      "case.import",
      body,
    );
    return c.json(output);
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
