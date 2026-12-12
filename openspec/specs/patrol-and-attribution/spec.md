# Patrol and Attribution

## Scope
Automated search patrol tasks, LLM-powered relevance/attribution analysis, playbooks, and async queue execution.

## Current Behavior (Code-Verified)
- **Schema** (`packages/core/drizzle/0003_wise_mariko_yashida.sql`, `0004_glorious_wasp.sql`, `0006_rapid_harrier.sql`): `patrol_queries`, `patrol_tasks`, `patrol_runs`, `patrol_hits`, `llm_providers`, `attributions`, `attribution_runs`, `playbooks`, `queue_jobs`.
- **Actions** (`packages/core/src/actions/`):
  - `patrol.*`: `createPatrolQueryAction`, `listPatrolQueriesAction`, `deletePatrolQueryAction`, `createPatrolTaskAction`, `listPatrolTasksAction`, `getPatrolTaskAction`, `updatePatrolTaskAction`, `deletePatrolTaskAction`, `runPatrolTaskAction`, `listPatrolHitsAction`, `openPatrolCaseAction`, `listPatrolRunsAction`.
  - `llmProvider.*`: `createLlmProviderAction`, `listLlmProvidersAction`, `updateLlmProviderAction`, `deleteLlmProviderAction`, `testLlmProviderAction`.
  - `attribution.*`: `submitAttributionAction`, `confirmAttributionAction`, `rejectAttributionAction`, `runAttributionAction`, `listAttributionsAction`.
  - `playbook.*`: `getPlaybookAction`, `updatePlaybookAction`.
- **Execution**: Cloudflare Queue consumers (`packages/worker`) and Node SQLite queue/scheduler (`packages/server`).
