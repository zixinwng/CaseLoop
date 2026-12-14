import { and, asc, desc, eq } from "drizzle-orm";
import { writeAuditLog } from "../audit/log";
import type { Database } from "../db/database";
import {
  clusterHandoffs,
  sisterLinks,
  type ClusterRootCauseCategory,
} from "../db/schema";
import {
  decryptCredential,
  loadCredentialKey,
} from "../crypto/credentials";
import { ActionError } from "../errors";
import { hmacSha256Hex } from "../webhooks/signature";
import type { ActionServices } from "../runtime/services";
import { findCluster } from "./assignment";
import {
  representativeQueriesFor,
  type ClusterRepresentativeQuery,
} from "./read";

/**
 * One-click cluster handoff to RulePilot (CONTRACTS.md v2.0.1 §3.3 direction
 * C). The local cluster is never mutated by a push: the receiver owns rule
 * drafting, and a `ruleset.published` webhook advances the cluster later.
 */
export const HANDOFF_TIMEOUT_MS = 5_000;

export interface ClusterHandoffOutput {
  handoff_id: string;
  cluster_id: string;
  status: "sent";
  upstream_status: number;
  workbench_url: string | null;
  idempotency_key: string;
}

export interface HandoffPayload {
  event: "cluster.handoff";
  cluster_id: string;
  title: string;
  root_cause_category: ClusterRootCauseCategory | null;
  root_cause_summary: string | null;
  recommendation: string | null;
  suggested_merge_cluster_ids: string[];
  affected_pv: number;
  case_count: number;
  representative_queries: ClusterRepresentativeQuery[];
  triggered_by: string | null;
  triggered_at: string;
}

export interface HandoffDeps {
  db: Database;
  services: ActionServices;
  fetchFn: typeof fetch;
}

function trimmedEndpoint(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.replace(/\/+$/, "");
}

function parseStringArray(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

async function resolveRulePilotLink(
  deps: HandoffDeps,
  tenantId: string,
): Promise<{ endpoint: string; secret: string }> {
  const [link] = await deps.db
    .select()
    .from(sisterLinks)
    .where(
      and(
        eq(sisterLinks.tenantId, tenantId),
        eq(sisterLinks.type, "rulepilot"),
        eq(sisterLinks.enabled, true),
      ),
    )
    .orderBy(asc(sisterLinks.name), asc(sisterLinks.id))
    .limit(1);

  const endpoint = trimmedEndpoint(link?.endpoint ?? null);
  if (link === undefined || endpoint === null || link.tokenEncrypted === null) {
    throw new ActionError(409, "integration_not_configured");
  }

  let key: CryptoKey | null;
  try {
    key = await loadCredentialKey({
      CREDENTIAL_KEY: deps.services.credentialKey,
    });
  } catch {
    throw new ActionError(503, "encryption_not_configured");
  }
  if (key === null) {
    throw new ActionError(503, "encryption_not_configured");
  }

  let secret: string;
  try {
    secret = await decryptCredential(key, link.tokenEncrypted);
  } catch {
    throw new ActionError(503, "encryption_not_configured");
  }
  if (secret.trim() === "") {
    throw new ActionError(409, "integration_not_configured");
  }
  return { endpoint, secret };
}

function responseWorkbenchUrl(body: unknown): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const record = body as Record<string, unknown>;
  for (const key of ["workbench_url", "redirect_url"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

/**
 * Push one cluster to the configured RulePilot link.
 *
 * Idempotency: a `sent` record with the same key is returned without an
 * outbound call; a `failed` record is retried with the same delivery id so the
 * receiver can dedupe. Local state is never changed on failure.
 */
export async function pushClusterToRulePilot(
  deps: HandoffDeps,
  tenantId: string,
  clusterId: string,
  input: { requestedBy: string | null; idempotencyKey?: string },
): Promise<ClusterHandoffOutput> {
  const cluster = await findCluster(deps.db, tenantId, clusterId);
  if (cluster === undefined) throw new ActionError(404, "not_found");

  const idempotencyKey =
    input.idempotencyKey?.trim() || `idem_${crypto.randomUUID()}`;

  const [existing] = await deps.db
    .select()
    .from(clusterHandoffs)
    .where(
      and(
        eq(clusterHandoffs.tenantId, tenantId),
        eq(clusterHandoffs.idempotencyKey, idempotencyKey),
      ),
    )
    .orderBy(desc(clusterHandoffs.createdAt))
    .limit(1);

  if (existing !== undefined && existing.status === "sent") {
    return {
      handoff_id: existing.id,
      cluster_id: existing.clusterId,
      status: "sent",
      upstream_status: existing.upstreamStatus ?? 202,
      workbench_url: existing.workbenchUrl,
      idempotency_key: existing.idempotencyKey,
    };
  }

  const link = await resolveRulePilotLink(deps, tenantId);

  const representatives = await representativeQueriesFor(deps.db, tenantId, [
    cluster.id,
  ]);
  const payload: HandoffPayload = {
    event: "cluster.handoff",
    cluster_id: cluster.id,
    title: cluster.title,
    root_cause_category: cluster.rootCauseCategory,
    root_cause_summary: cluster.rootCauseSummary,
    recommendation: cluster.recommendation,
    suggested_merge_cluster_ids: parseStringArray(
      cluster.suggestedMergeClusterIdsJson,
    ),
    affected_pv: cluster.affectedPv,
    case_count: cluster.caseCount,
    representative_queries: representatives.get(cluster.id) ?? [],
    triggered_by: input.requestedBy,
    triggered_at: new Date().toISOString(),
  };
  const rawBody = JSON.stringify(payload);
  const signature = await hmacSha256Hex(link.secret, rawBody);
  const handoffId = existing?.id ?? newId("hnd");
  // The handoff id is the delivery id: one stable identity across retries.
  const deliveryId = existing?.deliveryId ?? handoffId;
  const requestHash = await sha256Hex(rawBody);

  let upstreamStatus = 0;
  let workbenchUrl: string | null = null;
  let errorCode: string | null = null;

  try {
    const response = await deps.fetchFn(
      `${link.endpoint}/v1/webhooks/caseloop`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Contractual headers plus the standard aliases (CONTRACTS §2/§3.3).
          "x-caseloop-event": "cluster.handoff",
          "x-caseloop-delivery-id": deliveryId,
          "x-caseloop-signature": `sha256=${signature}`,
          "x-searchlab-event": "cluster.handoff",
          "x-searchlab-delivery-id": deliveryId,
          "x-searchlab-signature": `sha256=${signature}`,
        },
        body: rawBody,
        signal: AbortSignal.timeout(HANDOFF_TIMEOUT_MS),
      },
    );
    upstreamStatus = response.status;

    if (response.status < 200 || response.status >= 300) {
      errorCode = "upstream_error";
    } else {
      try {
        workbenchUrl = responseWorkbenchUrl(await response.json());
      } catch {
        // A 2xx with an empty/invalid body is still an accepted handoff.
        workbenchUrl = null;
      }
    }
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    errorCode = name === "TimeoutError" || name === "AbortError"
      ? "timeout"
      : "upstream_error";
  }

  const status: "sent" | "failed" = errorCode === null ? "sent" : "failed";
  const now = new Date();

  if (existing === undefined) {
    try {
      await deps.db.insert(clusterHandoffs).values({
        id: handoffId,
        tenantId,
        clusterId: cluster.id,
        provider: "rulepilot",
        idempotencyKey,
        deliveryId,
        status,
        requestHash,
        upstreamStatus: upstreamStatus === 0 ? null : upstreamStatus,
        workbenchUrl,
        errorCode,
        requestedBy: input.requestedBy,
        createdAt: now,
        updatedAt: now,
      });
    } catch {
      // A concurrent identical key won the unique constraint; fall back to it.
      const [winner] = await deps.db
        .select()
        .from(clusterHandoffs)
        .where(
          and(
            eq(clusterHandoffs.tenantId, tenantId),
            eq(clusterHandoffs.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
      if (winner !== undefined && winner.status === "sent") {
        return {
          handoff_id: winner.id,
          cluster_id: winner.clusterId,
          status: "sent",
          upstream_status: winner.upstreamStatus ?? 202,
          workbench_url: winner.workbenchUrl,
          idempotency_key: winner.idempotencyKey,
        };
      }
    }
  } else {
    await deps.db
      .update(clusterHandoffs)
      .set({
        status,
        requestHash,
        upstreamStatus: upstreamStatus === 0 ? null : upstreamStatus,
        workbenchUrl,
        errorCode,
        updatedAt: now,
      })
      .where(eq(clusterHandoffs.id, existing.id));
  }

  await writeAuditLog(deps.db, {
    tenantId,
    userId: input.requestedBy,
    action: status === "sent" ? "cluster.handoff_sent" : "cluster.handoff_failed",
    entity: "cluster",
    entityId: cluster.id,
    detail: {
      handoffId,
      deliveryId,
      status,
      upstreamStatus: upstreamStatus === 0 ? null : upstreamStatus,
      errorCode,
      workbenchUrl,
    },
  });

  if (status === "failed") {
    throw new ActionError(502, "upstream_error");
  }

  return {
    handoff_id: handoffId,
    cluster_id: cluster.id,
    status: "sent",
    upstream_status: upstreamStatus,
    workbench_url: workbenchUrl,
    idempotency_key: idempotencyKey,
  };
}
