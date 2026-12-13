import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database";
import { memberships, users } from "../db/schema";
import { ActionError } from "../errors";

/**
 * Cross-project linkage validation (CONTRACTS.md §1): `ruleset_version` is an
 * immutable `rp-<slug>-v<seq>` string and an assignee must be an active member
 * of the acting tenant.
 */

export const RULESET_VERSION_PATTERN = /^rp-[A-Za-z0-9][A-Za-z0-9._-]*-v[0-9]+$/;

export const rulesetVersionSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(RULESET_VERSION_PATTERN);

export const experimentIdSchema = z.string().trim().min(1).max(200);

/** 422 invalid_assignee for a foreign, disabled or unknown user. */
export async function assertActiveAssignee(
  db: Database,
  tenantId: string,
  userId: string,
): Promise<void> {
  const [row] = await db
    .select({ id: users.id })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.userId, userId),
        eq(users.status, "active"),
      ),
    )
    .limit(1);
  if (row === undefined) {
    throw new ActionError(422, "invalid_assignee");
  }
}
