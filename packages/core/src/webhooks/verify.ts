import { ActionError } from "../errors";
import { verifyHmacSignature } from "./signature";

/**
 * Inbound webhook header protocol (CONTRACTS.md §2). Each provider may send its
 * own legacy header; `x-searchlab-*` is the shared standard and is read last so
 * the provider-specific header wins when both are present.
 */

export type WebhookProvider = "queryjudge" | "rulepilot" | "trafficlab" | "ingest";

export interface WebhookHeaders {
  signature: string | undefined;
  deliveryId: string | undefined;
  event: string | undefined;
}

const SIGNATURE_HEADERS: Record<WebhookProvider, string[]> = {
  queryjudge: ["x-qj-signature", "x-searchlab-signature"],
  rulepilot: ["x-searchlab-signature"],
  trafficlab: ["x-trafficlab-signature", "x-searchlab-signature"],
  ingest: ["x-searchlab-signature"],
};

const DELIVERY_HEADERS: Record<WebhookProvider, string[]> = {
  queryjudge: ["x-qj-delivery-id", "x-searchlab-delivery-id"],
  rulepilot: ["x-searchlab-delivery-id"],
  trafficlab: ["x-trafficlab-delivery-id", "x-searchlab-delivery-id"],
  ingest: ["x-searchlab-delivery-id"],
};

const EVENT_HEADERS: Record<WebhookProvider, string[]> = {
  queryjudge: ["x-qj-event"],
  rulepilot: ["x-searchlab-event"],
  trafficlab: ["x-trafficlab-event"],
  ingest: ["x-searchlab-event"],
};

/** Reads the first present header from a list of lowercase header names. */
function firstHeader(
  headers: Record<string, string | undefined>,
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const value = headers[name];
    if (value !== undefined && value.trim() !== "") return value;
  }
  return undefined;
}

export function readWebhookHeaders(
  provider: WebhookProvider,
  headers: Record<string, string | undefined>,
): WebhookHeaders {
  return {
    signature: firstHeader(headers, SIGNATURE_HEADERS[provider]),
    deliveryId: firstHeader(headers, DELIVERY_HEADERS[provider]),
    event: firstHeader(headers, EVENT_HEADERS[provider]),
  };
}

/** Delivery ids are mandatory (400); a blank header counts as missing. */
export function requireDeliveryId(
  deliveryId: string | undefined,
  _provider: WebhookProvider,
): string {
  if (deliveryId === undefined || deliveryId.trim() === "") {
    throw new ActionError(400, "missing_delivery_id");
  }
  return deliveryId.trim();
}

export interface VerifiedWebhook extends WebhookHeaders {
  deliveryId: string;
}

/**
 * Verifies one request against a known secret. Tenant resolution normally
 * verifies the signature while scanning links; this helper is the direct form
 * used when the link is already identified.
 */
export async function verifyWebhookRequest(
  provider: WebhookProvider,
  headers: Record<string, string | undefined>,
  rawBody: string,
  secret: string,
): Promise<VerifiedWebhook> {
  const parsed = readWebhookHeaders(provider, headers);
  const deliveryId = requireDeliveryId(parsed.deliveryId, provider);
  if (parsed.signature === undefined) {
    throw new ActionError(401, "invalid_signature");
  }
  if (!(await verifyHmacSignature(secret, rawBody, parsed.signature))) {
    throw new ActionError(401, "invalid_signature");
  }
  return { ...parsed, deliveryId };
}
