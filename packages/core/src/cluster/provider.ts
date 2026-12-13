import { findLlmProvider } from "../actions/llm-provider";
import {
  decryptCredential,
  loadCredentialKey,
} from "../crypto/credentials";
import type { Database } from "../db/database";
import type { LlmPurpose } from "../db/schema";
import type { LlmProviderConfig } from "../domain/llm";
import type { ActionServices } from "../runtime/services";

/**
 * Resolve a tenant's enabled provider for a purpose into the plain config the
 * domain modules consume. Unusable credentials degrade to `null` so the caller
 * can fall back (rules / manual editing) instead of failing the request.
 */
export async function resolveProviderConfig(
  db: Database,
  services: ActionServices,
  tenantId: string,
  purpose: LlmPurpose,
): Promise<LlmProviderConfig | null> {
  const row = await findLlmProvider(db, tenantId, purpose);
  if (row === undefined) return null;

  if (row.apiKey === null) {
    return {
      type: row.type,
      baseUrl: row.baseUrl,
      model: row.model,
      apiKey: null,
    };
  }

  try {
    const key = await loadCredentialKey({
      CREDENTIAL_KEY: services.credentialKey,
    });
    if (key === null) return null;
    const apiKey = await decryptCredential(key, row.apiKey);
    return {
      type: row.type,
      baseUrl: row.baseUrl,
      model: row.model,
      apiKey,
    };
  } catch {
    return null;
  }
}
