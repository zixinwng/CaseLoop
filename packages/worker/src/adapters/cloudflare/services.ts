import type {
  AttributionQueueMessage,
  EnrichQueueMessage,
  IngestQueueMessage,
} from "@caseloop/core/queues";
import type { ActionEnvironment } from "@caseloop/core/actions/types";
import type {
  ActionServices,
  AiRunner,
  CoreServices,
  JobQueue,
} from "@caseloop/core/runtime/services";
import { createDemoFetch, selectPasswordHasher } from "@caseloop/core";
import type { Env } from "../../env";
import { createDb } from "./db";
import { passwordHasher } from "./passwords";

export type ActionServicesInput =
  | Partial<Env>
  | ActionEnvironment
  | ActionServices
  | undefined;

/** The union of Worker env names and core service names, read defensively. */
interface BindingRecord {
  credentialKey?: string;
  CREDENTIAL_KEY?: string;
  enrichQueue?: JobQueue<EnrichQueueMessage>;
  CASE_ENRICH?: JobQueue<EnrichQueueMessage>;
  ingestQueue?: JobQueue<IngestQueueMessage>;
  CASE_INGEST?: JobQueue<IngestQueueMessage>;
  attributionQueue?: JobQueue<AttributionQueueMessage>;
  CASE_ATTRIBUTION?: JobQueue<AttributionQueueMessage>;
  ai?: AiRunner;
  AI?: AiRunner;
}

/**
 * Normalizes a Worker `Env` (or a legacy action environment / test double)
 * into the platform-neutral services the core consumes.
 */
export function actionServices(
  source: ActionServicesInput,
): ActionServices {
  if (source === undefined) return {};
  const record = source as BindingRecord;

  const services: ActionServices = {};

  const credentialKey = record.credentialKey ?? record.CREDENTIAL_KEY;
  if (credentialKey !== undefined) services.credentialKey = credentialKey;

  const enrichQueue = record.enrichQueue ?? record.CASE_ENRICH;
  if (enrichQueue !== undefined) services.enrichQueue = enrichQueue;

  const ingestQueue = record.ingestQueue ?? record.CASE_INGEST;
  if (ingestQueue !== undefined) services.ingestQueue = ingestQueue;

  const attributionQueue =
    record.attributionQueue ?? record.CASE_ATTRIBUTION;
  if (attributionQueue !== undefined) {
    services.attributionQueue = attributionQueue;
  }

  const ai = record.ai ?? record.AI;
  if (ai !== undefined) services.ai = ai;

  return services;
}

/** Builds the runtime services handed to the core HTTP app and consumers. */
export function buildServices(env: Env): CoreServices {
  const demoMode = env.DEMO_MODE === "true";
  return {
    db: createDb(env),
    sessions: env.SESSIONS,
    passwords: selectPasswordHasher(demoMode, passwordHasher),
    config: {
      credentialKey: env.CREDENTIAL_KEY,
      secureCookies: env.COOKIE_SECURE !== "false",
      demoMode,
      demoResetToken: env.DEMO_RESET_TOKEN,
      demoBaseUrl: env.DEMO_BASE_URL,
    },
    queues: {
      enrich: env.CASE_ENRICH,
      ingest: env.CASE_INGEST,
      attribution: env.CASE_ATTRIBUTION,
    },
    ai: env.AI,
    fetchFn:
      demoMode && env.DEMO_BASE_URL !== undefined
        ? createDemoFetch(env.DEMO_BASE_URL)
        : fetch,
  };
}
