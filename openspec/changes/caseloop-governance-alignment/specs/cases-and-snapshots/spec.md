# Spec Delta

## ADDED Requirements

### Requirement: Problem clustering and deduplicated Bad Case ingestion
The system SHALL ingest low-score queries from QueryJudge or manual/webhook inputs via `case.syncAndCluster`, group related queries into `problem_clusters` (by normalized query, category, or root-cause hint), compute `affected_pv`, and link created or deduplicated cases to their cluster.

#### Scenario: Batch low-score queries clustered into a single problem cluster
- **WHEN** `case.syncAndCluster` receives 10 low-score queries sharing a missing-synonym root-cause hint from QueryJudge `eval_id`
- **THEN** the system creates or updates one `problem_clusters` record, creates deduplicated `cases` linked via `cluster_id`, and returns `clusters[]` sorted by `affected_pv` descending

### Requirement: Rule and experiment linkage with rollout auto-close
The system SHALL store `linked_rule_id` (RulePilot) and `linked_exp_id` (TrafficLab) on `cases`, expose them in `case.get` / `case.update`, and automatically transition linked cases to `closed` when TrafficLab posts a signed `experiment.concluded` rollout webhook.

#### Scenario: TrafficLab rollout closes linked cases
- **WHEN** TrafficLab posts a signed `experiment.concluded` webhook with `decision: "rollout"` and `experiment_id`
- **THEN** CaseLoop transitions all open cases with matching `linked_exp_id` to `closed` and records a `case_events` audit entry
