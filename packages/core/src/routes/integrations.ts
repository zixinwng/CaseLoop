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

export const integrationRoutes = new Hono<AppEnv>();

/** `POST /v1/integrations/queryjudge/sync` (CONTRACTS §3.1). */
integrationRoutes.post(
  "/queryjudge/sync",
  requireAuth,
  tenantScope,
  async (c) => {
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
        "qj.sync",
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
  },
);
