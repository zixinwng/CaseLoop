import { and, eq, lt } from "drizzle-orm";
import type { Database } from "../db/database";
import { webhookDeliveries } from "../db/schema";

/**
 * Idempotency ledger shared by inbound webhooks and ingest items (design D4).
 * Entries are retained for at least seven days so retries are deduplicated.
 */

export type DeliveryProvider = "queryjudge" | "rulepilot" | "trafficlab" | "ingest";

export const DELIVERY_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1_000;

export interface DeliveryKey {
  tenantId: string;
  provider: DeliveryProvider;
  deliveryId: string;
}

export interface DeliveryRecord extends DeliveryKey {
  eventType: string;
  payloadHash: string;
  processedAt?: Date;
}

export type DeliveryCheck = "new" | "duplicate" | "mismatch";

export async function findDelivery(
  db: Database,
  key: DeliveryKey,
): Promise<typeof webhookDeliveries.$inferSelect | undefined> {
  const [row] = await db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.tenantId, key.tenantId),
        eq(webhookDeliveries.provider, key.provider),
        eq(webhookDeliveries.deliveryId, key.deliveryId),
      ),
    )
    .limit(1);
  return row;
}

export async function recordDelivery(
  db: Database,
  record: DeliveryRecord,
): Promise<void> {
  await db.insert(webhookDeliveries).values({
    tenantId: record.tenantId,
    provider: record.provider,
    deliveryId: record.deliveryId,
    eventType: record.eventType,
    processedAt: record.processedAt ?? new Date(),
    payloadHash: record.payloadHash,
  });
}

/**
 * Classifies a delivery without writing it: a fresh id, an identical replay, or
 * a reused id with a different payload (which is a 409, never a silent skip).
 */
export async function checkDelivery(
  db: Database,
  key: DeliveryKey,
  payloadHash: string,
): Promise<DeliveryCheck> {
  const existing = await findDelivery(db, key);
  if (existing === undefined) return "new";
  return existing.payloadHash === payloadHash ? "duplicate" : "mismatch";
}

export function deliveryRetentionCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - DELIVERY_RETENTION_DAYS * DAY_MS);
}

/** Cron retention: delete deliveries older than the cutoff (idempotent). */
export async function pruneDeliveries(
  db: Database,
  cutoff: Date = deliveryRetentionCutoff(),
): Promise<{ deleted: number }> {
  const removed = await db
    .delete(webhookDeliveries)
    .where(lt(webhookDeliveries.processedAt, cutoff))
    .returning({ deliveryId: webhookDeliveries.deliveryId });
  return { deleted: removed.length };
}
