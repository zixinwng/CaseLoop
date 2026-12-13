/**
 * The matrix-wide query normalisation and hash (CONTRACTS.md §1, design D2).
 *
 * `query_hash = sha256(lowercase(collapseWhitespace(trim(NFKC(raw)))))`, 64
 * lowercase hex characters. Every runtime (Worker, Node, CLI, MCP) must call
 * this module; no component may re-implement the algorithm.
 */

/** NFKC → trim → collapse Unicode whitespace to one U+0020 → lowercase. */
export function normalizeQuery(raw: string): string {
  return raw
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
}

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** SHA-256 of any UTF-8 string as lowercase hex (shared by ingest/import). */
export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return toHex(new Uint8Array(digest));
}

/** SHA-256 of the normalised query as lowercase hex. */
export async function computeQueryHash(raw: string): Promise<string> {
  return sha256Hex(normalizeQuery(raw));
}
