import { describe, expect, it } from "vitest";
import { webhookDeliveries } from "../src/db/schema";
import {
  checkDelivery,
  DELIVERY_RETENTION_DAYS,
  deliveryRetentionCutoff,
  findDelivery,
  pruneDeliveries,
  recordDelivery,
} from "../src/webhooks/deliveries";
import {
  constantTimeEqual,
  hmacSha256Hex,
  verifyHmacSignature,
} from "../src/webhooks/signature";
import {
  readWebhookHeaders,
  requireDeliveryId,
  verifyWebhookRequest,
} from "../src/webhooks/verify";
import { createTestDatabase } from "./support/sqlite";

const secret = "shared-secret";

function headers(values: Record<string, string>): Record<string, string> {
  return values;
}

describe("webhook header protocol", () => {
  it("prefers the provider header and falls back to x-searchlab-*", () => {
    expect(
      readWebhookHeaders(
        "queryjudge",
        headers({
          "x-qj-signature": "sha256=qj",
          "x-qj-delivery-id": "qj-1",
          "x-searchlab-signature": "sha256=std",
          "x-searchlab-delivery-id": "std-1",
        }),
      ),
    ).toEqual({
      signature: "sha256=qj",
      deliveryId: "qj-1",
      event: undefined,
    });

    expect(
      readWebhookHeaders(
        "trafficlab",
        headers({
          "x-trafficlab-signature": "sha256=tl",
          "x-trafficlab-delivery-id": "tl-1",
          "x-trafficlab-event": "experiment.concluded",
        }),
      ),
    ).toEqual({
      signature: "sha256=tl",
      deliveryId: "tl-1",
      event: "experiment.concluded",
    });

    expect(
      readWebhookHeaders(
        "rulepilot",
        headers({ "x-searchlab-signature": "sha256=rp" }),
      ),
    ).toEqual({
      signature: "sha256=rp",
      deliveryId: undefined,
      event: undefined,
    });
  });

  it("requires a delivery id before anything else (400 missing_delivery_id)", () => {
    expect(() => requireDeliveryId(undefined, "rulepilot")).toThrowError(
      expect.objectContaining({ status: 400, code: "missing_delivery_id" }),
    );
    expect(() => requireDeliveryId("   ", "rulepilot")).toThrowError(
      expect.objectContaining({ status: 400, code: "missing_delivery_id" }),
    );
    expect(requireDeliveryId(" delivery-1 ", "rulepilot")).toBe("delivery-1");
  });

  it("verifies the raw body and rejects a reserialized payload", async () => {
    const raw = '{"event":"ruleset.published","cluster_ids":["clu_01"]}';
    const signature = `sha256=${await hmacSha256Hex(secret, raw)}`;

    expect(await verifyHmacSignature(secret, raw, signature)).toBe(true);

    // Different whitespace means different bytes: only the original body is
    // valid input, never a parse/restringify round trip.
    const reserialized = JSON.stringify(JSON.parse(raw), null, 2);
    expect(await verifyHmacSignature(secret, reserialized, signature)).toBe(
      false,
    );
  });

  it("compares signatures in constant time and tolerates bare hex", async () => {
    const digest = await hmacSha256Hex(secret, "body");
    expect(constantTimeEqual(digest, digest.toUpperCase())).toBe(true);
    expect(constantTimeEqual(digest, digest.slice(0, -1))).toBe(false);
    expect(
      await verifyHmacSignature(secret, "body", digest),
    ).toBe(true);
  });

  it("verifies provider headers and throws invalid_signature on mismatch", async () => {
    const raw = '{"event":"experiment.concluded"}';
    const digest = await hmacSha256Hex(secret, raw);
    const verified = await verifyWebhookRequest(
      "trafficlab",
      headers({
        "x-trafficlab-signature": `sha256=${digest}`,
        "x-trafficlab-delivery-id": "tl-7",
        "x-trafficlab-event": "experiment.concluded",
      }),
      raw,
      secret,
    );
    expect(verified).toEqual({
      signature: `sha256=${digest}`,
      deliveryId: "tl-7",
      event: "experiment.concluded",
    });

    await expect(
      verifyWebhookRequest(
        "trafficlab",
        headers({
          "x-trafficlab-signature": "sha256=deadbeef",
          "x-trafficlab-delivery-id": "tl-8",
        }),
        raw,
        secret,
      ),
    ).rejects.toMatchObject({ status: 401, code: "invalid_signature" });
  });
});

describe("webhook delivery ledger", () => {
  it("classifies new, duplicate and mismatched deliveries per tenant/provider", async () => {
    const { db } = createTestDatabase();
    const key = {
      tenantId: "tenant-1",
      provider: "rulepilot" as const,
      deliveryId: "delivery-1",
    };

    expect(await checkDelivery(db, key, "hash-a")).toBe("new");
    await recordDelivery(db, {
      ...key,
      eventType: "ruleset.published",
      payloadHash: "hash-a",
    });

    expect(await checkDelivery(db, key, "hash-a")).toBe("duplicate");
    expect(await checkDelivery(db, key, "hash-b")).toBe("mismatch");
    expect(await findDelivery(db, key)).toMatchObject({ eventType: "ruleset.published" });

    // Another provider or tenant is an independent key.
    expect(
      await checkDelivery(db, { ...key, provider: "trafficlab" }, "hash-a"),
    ).toBe("new");
    expect(
      await checkDelivery(db, { ...key, tenantId: "tenant-2" }, "hash-a"),
    ).toBe("new");
  });

  it("retains deliveries for seven days and prunes only older rows", async () => {
    const { db } = createTestDatabase();
    const now = new Date("2026-12-13T12:00:00Z");
    const cutoff = deliveryRetentionCutoff(now);
    expect(cutoff.toISOString()).toBe("2026-12-06T12:00:00.000Z");
    expect(DELIVERY_RETENTION_DAYS).toBe(7);

    const base = { tenantId: "tenant-1", provider: "ingest" as const };
    await recordDelivery(db, {
      ...base,
      deliveryId: "fresh",
      eventType: "badcases.ingested",
      payloadHash: "h1",
      processedAt: new Date(now.getTime() - 60_000),
    });
    await recordDelivery(db, {
      ...base,
      deliveryId: "stale",
      eventType: "badcases.ingested",
      payloadHash: "h2",
      processedAt: new Date(cutoff.getTime() - 1_000),
    });

    expect(await pruneDeliveries(db, cutoff)).toEqual({ deleted: 1 });
    const rows = await db.select().from(webhookDeliveries);
    expect(rows.map((row) => row.deliveryId)).toEqual(["fresh"]);
    // Idempotent: nothing left to delete.
    expect(await pruneDeliveries(db, cutoff)).toEqual({ deleted: 0 });
  });
});
