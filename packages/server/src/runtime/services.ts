import { processAttributionMessage } from "@caseloop/core/attribution/consumer";
import { processEnrichMessage } from "@caseloop/core/enrich/consumer";
import {
  actionServices,
  type AttributionQueueMessage,
  type CoreServices,
  type Database,
  type EnrichQueueMessage,
  type IngestQueueMessage,
  type SessionStore,
} from "@caseloop/core";
import { createPasswordHasher } from "../adapters/passwords";
import {
  createDbQueue,
  createLimiter,
  type DbQueue,
} from "../adapters/queue";
import type { ServerConfig } from "../config";

export interface ServerQueues {
  enrich: DbQueue<EnrichQueueMessage>;
  ingest: DbQueue<IngestQueueMessage>;
  attribution: DbQueue<AttributionQueueMessage>;
}

export interface ServerRuntime {
  services: CoreServices;
  queues: ServerQueues;
}

/**
 * Builds the core services object for the Node SQLite runtime and wires the
 * durable queues to their core consumers.
 *
 * Every queue shares one limiter, so `QUEUE_CONCURRENCY` bounds the total
 * number of consumers running across all queues, not each queue alone.
 * `fetchFn` is injectable for tests; production always defaults to `fetch`.
 */
export function buildRuntime(
  config: ServerConfig,
  db: Database,
  sessions: SessionStore,
  fetchFn: typeof fetch = fetch,
): ServerRuntime {
  const services: CoreServices = {
    db,
    sessions,
    passwords: createPasswordHasher(),
    config: {
      credentialKey: config.credentialKey,
      secureCookies: config.cookieSecure,
    },
    queues: {},
    fetchFn,
  };

  // Resolved per message so the consumers observe the queues after they are
  // assigned below (attribution can enqueue follow-up work).
  const actions = () => actionServices(services);
  const limiter = createLimiter(config.queueConcurrency);

  const enrich = createDbQueue<EnrichQueueMessage>({
    db,
    queue: "case-enrich",
    concurrency: config.queueConcurrency,
    limiter,
    consumer: (body) =>
      processEnrichMessage({ db, services: actions(), fetchFn }, body),
  });

  // Batch 2 wires the L1/L2 ingest consumer; the queue exists so producers can
  // already persist work.
  const ingest = createDbQueue<IngestQueueMessage>({
    db,
    queue: "case-ingest",
    concurrency: config.queueConcurrency,
    limiter,
    consumer: async (body) => {
      console.warn(
        `ingest: no consumer registered yet (tenant ${body.tenantId})`,
      );
    },
  });

  const attribution = createDbQueue<AttributionQueueMessage>({
    db,
    queue: "case-attribution",
    concurrency: config.queueConcurrency,
    limiter,
    consumer: (body) =>
      processAttributionMessage({ db, services: actions(), fetchFn }, body),
  });

  const queues: ServerQueues = { enrich, ingest, attribution };
  services.queues = queues;
  return { services, queues };
}
