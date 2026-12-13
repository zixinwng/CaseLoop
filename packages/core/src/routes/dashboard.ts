import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { dispatchAction } from "../actions";
import { ActionError } from "../errors";
import { requireAuth } from "../middleware/auth";
import { tenantScope } from "../middleware/tenant";
import { type AppEnv, services } from "../runtime/context";
import { actionServices } from "../runtime/services";

function isActionError(error: unknown): error is ActionError {
  if (error instanceof ActionError) return true;
  return error instanceof Error && error.constructor.name === "ActionError";
}

export const dashboardRoutes = new Hono<AppEnv>();

/** `GET /v1/dashboard` governance overview (design D9/D14). */
dashboardRoutes.get("/", requireAuth, tenantScope, async (c) => {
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
      "dashboard.summary",
      {},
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
