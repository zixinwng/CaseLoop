import { and, eq } from "drizzle-orm";
import {
  decryptCredential,
  loadCredentialKey,
} from "../crypto/credentials";
import type { Database } from "../db/database";
import { sisterLinks } from "../db/schema";
import type { ActionServices } from "../runtime/services";
import { verifyHmacSignature } from "./signature";

/**
 * Tenant resolution for link-based HMAC requests (design D11). Signatures are
 * verified against every enabled link of the relevant provider type; exactly
 * one match wins, zero is unauthorised and more than one is a configuration
 * error (`ambiguous_link`) rather than a guess.
 */

export type ResolveResult =
  | { status: "ok"; tenantId: string; linkId: string }
  | { status: "none" }
  | { status: "ambiguous" };

type LinkRow = typeof sisterLinks.$inferSelect;

async function decryptLinkSecret(
  services: ActionServices,
  row: LinkRow,
): Promise<string | null> {
  if (row.tokenEncrypted === null) return null;
  try {
    const key = await loadCredentialKey({
      CREDENTIAL_KEY: services.credentialKey,
    });
    if (key === null) return null;
    return await decryptCredential(key, row.tokenEncrypted);
  } catch {
    return null;
  }
}

async function enabledLinks(
  db: Database,
  type?: "queryjudge" | "rulepilot" | "trafficlab",
): Promise<LinkRow[]> {
  const where =
    type === undefined
      ? eq(sisterLinks.enabled, true)
      : and(eq(sisterLinks.enabled, true), eq(sisterLinks.type, type));
  return db.select().from(sisterLinks).where(where);
}

function parseConfig(row: LinkRow): Record<string, unknown> {
  if (row.configJson === null) return {};
  try {
    const value: unknown = JSON.parse(row.configJson);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function resolveTenantBySignature(
  db: Database,
  services: ActionServices,
  rawBody: string,
  signatureHeader: string | undefined,
  opts: { type?: "queryjudge" | "rulepilot" | "trafficlab"; projectId?: string } = {},
): Promise<ResolveResult> {
  if (signatureHeader === undefined) return { status: "none" };

  let rows = await enabledLinks(db, opts.type);

  // QueryJudge's project_id is the strong identifier: when it uniquely
  // identifies a link, only that link's secret may verify the body.
  if (opts.projectId !== undefined) {
    const projectMatches = rows.filter(
      (row) => parseConfig(row).project_id === opts.projectId,
    );
    if (projectMatches.length > 1) return { status: "ambiguous" };
    if (projectMatches.length === 1) rows = projectMatches;
  }

  const matched: LinkRow[] = [];
  for (const row of rows) {
    const secret = await decryptLinkSecret(services, row);
    if (secret === null) continue;
    if (await verifyHmacSignature(secret, rawBody, signatureHeader)) {
      matched.push(row);
      if (matched.length > 1) return { status: "ambiguous" };
    }
  }

  if (matched.length === 0) return { status: "none" };
  const link = matched[0]!;
  return { status: "ok", tenantId: link.tenantId, linkId: link.id };
}

/** Ingest HMAC: any enabled sister link of the tenant can produce Badcases. */
export function resolveIngestTenant(
  db: Database,
  services: ActionServices,
  rawBody: string,
  signatureHeader: string | undefined,
): Promise<ResolveResult> {
  return resolveTenantBySignature(db, services, rawBody, signatureHeader);
}

export function resolveQueryJudgeTenant(
  db: Database,
  services: ActionServices,
  rawBody: string,
  signatureHeader: string | undefined,
  projectId: string | undefined,
): Promise<ResolveResult> {
  return resolveTenantBySignature(db, services, rawBody, signatureHeader, {
    type: "queryjudge",
    ...(projectId === undefined ? {} : { projectId }),
  });
}

export function resolveRulePilotTenant(
  db: Database,
  services: ActionServices,
  rawBody: string,
  signatureHeader: string | undefined,
): Promise<ResolveResult> {
  return resolveTenantBySignature(db, services, rawBody, signatureHeader, {
    type: "rulepilot",
  });
}

export function resolveTrafficLabTenant(
  db: Database,
  services: ActionServices,
  rawBody: string,
  signatureHeader: string | undefined,
): Promise<ResolveResult> {
  return resolveTenantBySignature(db, services, rawBody, signatureHeader, {
    type: "trafficlab",
  });
}
