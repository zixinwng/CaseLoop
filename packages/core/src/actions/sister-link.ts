import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  encryptCredential,
  isEncrypted,
  loadCredentialKey,
} from "../crypto/credentials";
import type { Database } from "../db/database";
import { sisterLinks } from "../db/schema";
import { ActionError, defineAction, type Permission } from "./types";
import type { ActionServices } from "../runtime/services";

/** Sister link management (design D12/D16): credentials are always encrypted. */

export const sisterLinkWritePermission: Permission = {
  kind: "role",
  roles: ["tenant_admin", "member"],
};

export const sisterLinkReadPermission: Permission = {
  kind: "role",
  roles: ["tenant_admin", "member", "viewer"],
};

const linkType = z.enum(["queryjudge", "rulepilot", "trafficlab"]);

export const SISTER_LINK_TYPES = linkType.options;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const endpointSchema = z.string().trim().min(1).max(2_000);

const configSchema = z.record(z.string(), z.unknown());

const createInput = z.object({
  type: linkType,
  name: z.string().trim().min(1).max(200),
  endpoint: endpointSchema.optional(),
  token: z.string().min(1).max(4_000).optional(),
  config: configSchema.optional(),
  enabled: z.boolean().optional(),
});

const listInput = z.object({});

const updateInput = z.object({
  id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200).optional(),
  endpoint: endpointSchema.nullable().optional(),
  token: z.string().min(1).max(4_000).nullable().optional(),
  config: configSchema.nullable().optional(),
  enabled: z.boolean().optional(),
});

const idInput = z.object({ id: z.string().trim().min(1).max(200) });

export interface SisterLinkDto {
  id: string;
  type: "queryjudge" | "rulepilot" | "trafficlab";
  name: string;
  endpoint: string | null;
  has_token: boolean;
  config: Record<string, unknown>;
  enabled: boolean;
}

type LinkRow = typeof sisterLinks.$inferSelect;

function parseConfig(raw: string | null): Record<string, unknown> {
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

export function serializeSisterLink(row: LinkRow): SisterLinkDto {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    endpoint: row.endpoint,
    // The stored secret is never returned; only its presence is exposed.
    has_token: row.tokenEncrypted !== null && isEncrypted(row.tokenEncrypted),
    config: parseConfig(row.configJson),
    enabled: row.enabled,
  };
}

async function encryptToken(
  services: ActionServices,
  token: string,
): Promise<string> {
  let key: CryptoKey | null;
  try {
    key = await loadCredentialKey({ CREDENTIAL_KEY: services.credentialKey });
  } catch {
    throw new ActionError(503, "encryption_not_configured");
  }
  if (key === null) {
    throw new ActionError(503, "encryption_not_configured");
  }
  return await encryptCredential(key, token);
}

export const listSisterLinksAction = defineAction<
  z.infer<typeof listInput>,
  SisterLinkDto[]
>({
  name: "sisterLink.list",
  description: "List sister-system links for the current tenant.",
  input: listInput,
  permission: sisterLinkReadPermission,
  trustDefault: "auto",
  audit: { entity: "integration" },
  handler: async (ctx) => {
    const rows = await ctx.db
      .select()
      .from(sisterLinks)
      .where(eq(sisterLinks.tenantId, ctx.actor.tenantId))
      .orderBy(asc(sisterLinks.name), asc(sisterLinks.id));
    return rows.map(serializeSisterLink);
  },
});

export const createSisterLinkAction = defineAction<
  z.infer<typeof createInput>,
  SisterLinkDto
>({
  name: "sisterLink.create",
  description:
    "Create a sister-system link (QueryJudge, RulePilot or TrafficLab) with an encrypted credential.",
  input: createInput,
  permission: sisterLinkWritePermission,
  trustDefault: "auto",
  audit: { entity: "integration", entityId: (out) => out.id },
  handler: async (ctx, input) => {
    if (input.endpoint !== undefined && !isHttpUrl(input.endpoint)) {
      throw new ActionError(422, "invalid_params");
    }
    await assertUniqueQueryJudgeProject(ctx.db, ctx.actor.tenantId, {
      type: input.type,
      config: input.config,
      enabled: input.enabled ?? true,
    });

    const id = `lnk_${crypto.randomUUID()}`;
    const tokenEncrypted =
      input.token === undefined
        ? null
        : await encryptToken(ctx.services, input.token);

    await ctx.db.insert(sisterLinks).values({
      id,
      tenantId: ctx.actor.tenantId,
      type: input.type,
      name: input.name,
      endpoint: input.endpoint ?? null,
      tokenEncrypted,
      configJson:
        input.config === undefined ? null : JSON.stringify(input.config),
      enabled: input.enabled ?? true,
    });

    const [row] = await ctx.db
      .select()
      .from(sisterLinks)
      .where(eq(sisterLinks.id, id));
    if (row === undefined) throw new ActionError(500, "internal_server_error");
    return serializeSisterLink(row);
  },
});

export const updateSisterLinkAction = defineAction<
  z.infer<typeof updateInput>,
  SisterLinkDto
>({
  name: "sisterLink.update",
  description:
    "Update or disable a sister-system link; a null token clears the credential.",
  input: updateInput,
  permission: sisterLinkWritePermission,
  trustDefault: "auto",
  audit: { entity: "integration", entityId: (out) => out.id },
  handler: async (ctx, input) => {
    const [row] = await ctx.db
      .select()
      .from(sisterLinks)
      .where(
        and(
          eq(sisterLinks.id, input.id),
          eq(sisterLinks.tenantId, ctx.actor.tenantId),
        ),
      )
      .limit(1);
    if (row === undefined) throw new ActionError(404, "not_found");

    if (
      input.endpoint !== undefined &&
      input.endpoint !== null &&
      !isHttpUrl(input.endpoint)
    ) {
      throw new ActionError(422, "invalid_params");
    }

    const changes: Record<string, unknown> = {};
    if (input.name !== undefined) changes.name = input.name;
    if (input.endpoint !== undefined) changes.endpoint = input.endpoint;
    if (input.config !== undefined) {
      changes.configJson =
        input.config === null ? null : JSON.stringify(input.config);
    }
    if (input.enabled !== undefined) changes.enabled = input.enabled;
    if (input.token !== undefined) {
      changes.tokenEncrypted =
        input.token === null
          ? null
          : await encryptToken(ctx.services, input.token);
    }

    if (Object.keys(changes).length === 0) {
      throw new ActionError(422, "invalid_params");
    }

    const nextConfig =
      input.config === undefined ? parseConfig(row.configJson) : input.config;
    const nextEnabled =
      input.enabled === undefined ? row.enabled : input.enabled;
    if (
      nextConfig !== null &&
      nextConfig.project_id !== undefined &&
      nextEnabled
    ) {
      await assertUniqueQueryJudgeProject(ctx.db, ctx.actor.tenantId, {
        type: row.type,
        config: nextConfig,
        enabled: true,
        excludeId: row.id,
      });
    }

    await ctx.db
      .update(sisterLinks)
      .set(changes)
      .where(eq(sisterLinks.id, row.id));

    const [updated] = await ctx.db
      .select()
      .from(sisterLinks)
      .where(eq(sisterLinks.id, row.id));
    if (updated === undefined) {
      throw new ActionError(500, "internal_server_error");
    }
    return serializeSisterLink(updated);
  },
});

export const deleteSisterLinkAction = defineAction<
  z.infer<typeof idInput>,
  { ok: true }
>({
  name: "sisterLink.delete",
  description: "Delete a sister-system link from the current tenant.",
  input: idInput,
  permission: sisterLinkWritePermission,
  trustDefault: "auto",
  audit: { entity: "integration", entityId: (_out, input) => input.id },
  handler: async (ctx, input) => {
    const result = await ctx.db
      .delete(sisterLinks)
      .where(
        and(
          eq(sisterLinks.id, input.id),
          eq(sisterLinks.tenantId, ctx.actor.tenantId),
        ),
      )
      .returning({ id: sisterLinks.id });
    if (result.length === 0) throw new ActionError(404, "not_found");
    return { ok: true };
  },
});

interface ProjectCheck {
  type: "queryjudge" | "rulepilot" | "trafficlab";
  config: Record<string, unknown> | undefined | null;
  enabled: boolean;
  excludeId?: string;
}

async function assertUniqueQueryJudgeProject(
  db: Database,
  tenantId: string,
  check: ProjectCheck,
): Promise<void> {
  if (check.type !== "queryjudge" || check.enabled !== true) return;
  const projectId = check.config?.project_id;
  if (typeof projectId !== "string" || projectId.trim() === "") return;

  const rows = await db
    .select()
    .from(sisterLinks)
    .where(
      and(
        eq(sisterLinks.tenantId, tenantId),
        eq(sisterLinks.type, "queryjudge"),
        eq(sisterLinks.enabled, true),
      ),
    );
  const conflict = rows.find(
    (row) =>
      row.id !== check.excludeId &&
      parseConfig(row.configJson).project_id === projectId,
  );
  if (conflict !== undefined) {
    throw new ActionError(422, "invalid_params");
  }
}
