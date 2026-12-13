import { and, eq } from "drizzle-orm";
import type { Database } from "../db/database";
import { webhookDeliveries } from "../db/schema";

/** Idempotency ledger shared by inbound webhooks and ingest items. */
export type DeliveryProvider = "queryjudge" | "rulepilot" | "trafficlab" | "ingest";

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
