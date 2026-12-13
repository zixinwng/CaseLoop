/**
 * HMAC-SHA256 webhook/ingest signature (CONTRACTS.md §2). Signatures are
 * computed over the raw request bytes and compared in constant time.
 */

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** `x-searchlab-signature` style: `sha256=<hex>` (bare hex is tolerated). */
export function parseSignatureHeader(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const match = /^sha256=([0-9a-fA-F]+)$/.exec(trimmed);
  if (match !== null) return match[1]!.toLowerCase();
  return /^[0-9a-fA-F]+$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export async function hmacSha256Hex(
  secret: string,
  rawBody: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );
  return toHex(new Uint8Array(signature));
}

/** Length-independent-timing comparison of two hex strings. */
export function constantTimeEqual(left: string, right: string): boolean {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  let difference = a.length ^ b.length;
  const max = Math.max(a.length, b.length);
  for (let index = 0; index < max; index += 1) {
    difference |=
      (a.charCodeAt(index) | 0) ^ (b.charCodeAt(index) | 0);
  }
  return difference === 0;
}

export async function verifyHmacSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
): Promise<boolean> {
  const provided = parseSignatureHeader(header);
  if (provided === null) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return constantTimeEqual(expected, provided);
}
