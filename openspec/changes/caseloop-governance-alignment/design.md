# Design

## Context

See `proposal.md` for motivation. CaseLoop's `packages/core/src/actions/` currently registers `patrol.*` (`patrol.ts`, `patrol-runs.ts`, `domain/patrol-rules.ts`) and `regression.*` (`regression.ts`, `regression/consumer.ts`, `domain/regression-rules.ts`). Removing these out-of-scope modules keeps CaseLoop focused on Bad Case ingestion, clustering, root-cause attribution, and lifecycle tracking.

## Goals / Non-Goals

**Goals:**
- Introduce `problem_clusters` and `case.syncAndCluster` so AI Agents and operators work at the cluster level rather than triaging duplicate per-query tickets.
- Add `linked_rule_id` and `linked_exp_id` on `cases` plus `/v1/webhooks/trafficlab` for automatic closure on rollout.
- Cleanly remove `patrol` and `regression` code, routes, queue consumers, UI pages, and tests so future Agents have zero ambiguity about CaseLoop's boundaries.

**Non-Goals:**
- CaseLoop will NOT execute search relevance scoring or rule-replay diffs internally.
- No breaking changes to `caseloop-mcp` transport or existing `case.*`, `snapshot.*`, `attribution.*`, or `case.statsByVariant` actions.

## Decisions

- **Clustering Strategy**: Deterministic grouping first (exact/normalized query prefix + category/error_tag/root_cause_guess), with optional Agent-supplied `cluster_key` override. *Alternative*: embedding vector clustering in Worker; rejected for MVP due to D1/Worker latency and complexity.
- **Patrol & Regression Removal**: Remove `patrol.*` and `regression.*` from `actions/index.ts`, `queues.ts`, Worker/Server schedulers, and Web router/nav, accompanied by a clean Drizzle migration dropping `patrol_*` and `regression_runs` tables (or archiving data before drop).
- **QJ Pull**: Reuse `qjIntegration` / `qj/client.ts` (slimmed down to read-only low-score query fetch) to support `case.syncAndCluster(source: "queryjudge", eval_id)`.

## Risks / Trade-offs

- **Existing deployments with `patrol_*` / `regression_runs` rows** → Document migration note; run Drizzle migration only after confirming no production data needs export.
- **Test suite updates** → Removing `patrol` and `regression` requires removing their dedicated test files (`patrol-rules.test.ts`, `qj-track.test.ts`, etc.) and updating `actions/index.ts` snapshots/tests.
