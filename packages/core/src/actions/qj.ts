import { z } from "zod";
import { defineAction } from "./types";
import { caseWritePermission } from "./case";
import {
  syncQueryJudgeRound,
  type QjSyncResult,
} from "../qj/sync";

const qjSyncInput = z.object({
  round_id: z.string().trim().min(1).max(200),
  max_score: z.number().positive().optional(),
  project_id: z.string().trim().min(1).max(200).optional(),
});

export const qjSyncAction = defineAction<
  z.infer<typeof qjSyncInput>,
  QjSyncResult
>({
  name: "qj.sync",
  description:
    "Pull low-score queries for a QueryJudge round into CaseLoop as Badcases.",
  input: qjSyncInput,
  permission: caseWritePermission,
  trustDefault: "auto",
  audit: {
    entity: "integration",
    entityId: (out) => out.round_id,
    detail: (out) => ({
      ingested: out.ingested,
      deduplicated: out.deduplicated,
      clusterIds: out.cluster_ids,
    }),
  },
  handler: (ctx, input) =>
    syncQueryJudgeRound(
      { db: ctx.db, services: ctx.services, fetchFn: ctx.fetchFn },
      ctx.actor,
      input,
    ),
});
