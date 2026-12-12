# Proposal

## Why

CaseLoop ("工单大脑" / CaseDo in the product matrix) currently overlaps with QueryJudge and RulePilot by hosting its own `patrol` evaluation engine and `regression` rule-replay/QJ-polling pipeline, while missing core matrix responsibilities: automatic clustering/deduplication (`problem_clusters`), QueryJudge low-score ingestion, and closed-loop `linked_rule_id` / `linked_exp_id` tracking.

## What Changes

- Add `problem_clusters` table and clustering/deduplication actions (`case.syncAndCluster`) to ingest low-score queries from QueryJudge (or manual/webhook sources), group related Bad Cases into clusters with `affected_pv` and `root_cause_guess`, and prevent duplicate tickets.
- Extend `cases` and `case.update` / `case.transition` to bind `linked_rule_id` (RulePilot) and `linked_exp_id` (TrafficLab), plus a signed `/v1/webhooks/trafficlab` handler to auto-close linked cases when an experiment rolls out.
- **BREAKING / Removal**: Deprecate and remove the out-of-scope `patrol` evaluation engine (`patrol.*` actions, `patrol_*` tables, `domain/patrol-rules.ts`) and `regression` replay/QJ-polling orchestrator (`regression.*` actions, `regression_runs`, `domain/regression-rules.ts`, `regression/consumer.ts`), reassigning offline evaluation to **QueryJudge** and rule sandbox/replay to **RulePilot**.

## Capabilities

### New Capabilities
<!-- None: extends existing CaseLoop capabilities -->

### Modified Capabilities
- `cases-and-snapshots`: Add `problem_clusters`, `case.syncAndCluster`, `linked_rule_id` / `linked_exp_id` linkage, and TrafficLab rollout auto-close webhook.
- `patrol-and-attribution`: Remove `patrol` automated evaluation/hit-detection requirements (retain `attribution.*`, `llmProvider.*`, and `playbook.*`).
- `regression-and-integrations`: Remove `regression` rule-replay and QJ-polling requirements (retain `caseloop-mcp`, `cl` CLI, `api-client`, `web`, and `qjIntegration` read config if needed for low-score pull).

## Impact

- **Database**: New Drizzle migration adding `problem_clusters`, `cases.cluster_id`, `cases.linked_rule_id`, `cases.linked_exp_id`, and `cases.affected_pv`; dropping or retiring `patrol_*` and `regression_runs` tables.
- **Code**: `packages/core/src/actions/`, `packages/core/src/domain/`, `packages/worker/`, `packages/server/`, `packages/web/`.
- **Sister Projects**: Consumes QueryJudge low-score query exports; provides `cluster_id` / `case_id` to RulePilot; receives `experiment.concluded` webhooks from TrafficLab.
