# Tasks

## 1. Problem Clusters & Closed-Loop Linkage
- [ ] 1.1 Add Drizzle migration for `problem_clusters` table and `cases.cluster_id`, `cases.linked_rule_id`, `cases.linked_exp_id`, `cases.affected_pv` columns.
- [ ] 1.2 Implement `case.syncAndCluster` action (supporting `source: "queryjudge" | "manual"`, deduplication by normalized query + cluster key, and `affected_pv` aggregation).
- [ ] 1.3 Extend `case.get`, `case.list`, and `case.update` actions to read/update `linked_rule_id`, `linked_exp_id`, and `root_cause`.
- [ ] 1.4 Implement signed `/v1/webhooks/trafficlab` endpoint to auto-close cases matching `linked_exp_id` on `decision: "rollout"` and `/v1/webhooks/queryjudge` to trigger `syncAndCluster` on eval completion.

## 2. Remove Out-of-Scope Patrol & Regression Modules
- [ ] 2.1 Remove `patrol.*` and `regression.*` action registrations from `packages/core/src/actions/index.ts` and delete `patrol.ts`, `patrol-runs.ts`, `regression.ts`, `domain/patrol-rules.ts`, `domain/regression-rules.ts`, `regression/consumer.ts`.
- [ ] 2.2 Remove patrol/regression queue consumers and cron schedulers from `packages/worker` and `packages/server`.
- [ ] 2.3 Remove `PatrolPage.vue` / `Regression` UI views and navigation items from `packages/web`, and add Cluster view + `linked_rule_id`/`linked_exp_id` badges on Case detail.
- [ ] 2.4 Remove obsolete `patrol` / `regression` unit/integration tests and add Drizzle migration dropping `patrol_*` and `regression_runs` tables.

## 3. Verification
- [ ] 3.1 Add tests for `case.syncAndCluster` deduplication, `linked_rule_id`/`linked_exp_id` updates, and TrafficLab rollout auto-close webhook.
- [ ] 3.2 Run `pnpm -r test`, `pnpm check:client-boundary`, `pnpm build:web`, and typechecks across `@caseloop/core`, `@caseloop/server`, `@caseloop/cli`, and `worker`.
