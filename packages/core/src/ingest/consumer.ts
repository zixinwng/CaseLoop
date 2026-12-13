import type { Actor } from "../actions/types";
import type { Database } from "../db/database";
import type { IngestQueueMessage } from "../queues";
import type { ActionServices } from "../runtime/services";
import { syncQueryJudgeRound } from "../qj/sync";

/** One CASE_INGEST consumer message: currently the QueryJudge pull path. */
export interface IngestConsumerDeps {
  db: Database;
  services: ActionServices;
  fetchFn?: typeof fetch;
}

function systemActor(tenantId: string): Actor {
  return {
    type: "system",
    userId: null,
    tenantId,
    role: "member",
    authMethod: "system",
    scopes: ["*"],
  };
}

export async function processIngestMessage(
  deps: IngestConsumerDeps,
  message: IngestQueueMessage,
): Promise<void> {
  if (message.roundId !== undefined) {
    await syncQueryJudgeRound(deps, systemActor(message.tenantId), {
      round_id: message.roundId,
      ...(message.maxScore === undefined ? {} : { max_score: message.maxScore }),
      ...(message.projectId === undefined
        ? {}
        : { project_id: message.projectId }),
    });
    return;
  }

  console.warn(
    `ingest: message for tenant ${message.tenantId} has no roundId; acknowledged`,
  );
}
