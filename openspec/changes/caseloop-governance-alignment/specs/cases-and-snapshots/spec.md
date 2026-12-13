# Spec Delta

## ADDED Requirements

### Requirement: Case source enumeration
CaseLoop SHALL restrict `cases.source` to `manual`, `queryjudge`, `online_signal`, `feedback`, and `csv_import`.

#### Scenario: Feedback source
- **WHEN** the legacy report webhook creates a Case
- **THEN** the Case source is `feedback`

#### Scenario: QueryJudge source
- **WHEN** a low-score query is pulled from QueryJudge
- **THEN** the Case source is `queryjudge`

#### Scenario: Unsupported source rejected
- **WHEN** a caller supplies `source: "patrol"` or any value outside the five supported sources
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Case lifecycle with verification
CaseLoop SHALL use `new`, `triaged`, `attributed`, `fixing`, `verified`, `closed`, and `reopened`, with `new → triaged → attributed → fixing → verified → closed` and `closed → reopened → triaged`.

#### Scenario: Fix enters verification
- **WHEN** a Case in `fixing` is verified
- **THEN** it moves to `verified`

#### Scenario: Verified case closes
- **WHEN** a Case in `verified` is closed
- **THEN** it moves to `closed`

#### Scenario: Regression state rejected
- **WHEN** a caller requests `pending_regression`
- **THEN** CaseLoop returns `422 invalid_params`

#### Scenario: Reopened case returns to triage
- **WHEN** a closed Case is reopened and then triaged
- **THEN** the Case follows `closed → reopened → triaged` and clears the current attribution pointer

### Requirement: Case aggregation fields
CaseLoop SHALL store `query_hash`, `signal_type`, `affected_pv`, `occurrence_count`, `symptom_tags_json`, and `reasons_json` on Cases.

#### Scenario: Default signal type
- **WHEN** a Case is created without `signal_type`
- **THEN** it defaults to `low_relevance`

#### Scenario: Affected PV recorded
- **WHEN** a Case is created from an ingest item with `affected_pv: 340`
- **THEN** the Case stores `affected_pv = 340`

#### Scenario: Occurrence starts at one
- **WHEN** a new Case is created
- **THEN** `occurrence_count = 1`

#### Scenario: Tags parsed on read
- **WHEN** a Case with `symptom_tags_json` is read
- **THEN** the API returns `symptom_tags` as an array, degrading invalid JSON to an empty array

### Requirement: Case context and linkage fields
CaseLoop SHALL store `cluster_id`, `source_round_id`, `experiment_id`, `variant_key`, `linked_ruleset_version`, and `linked_experiment_id` on Cases.

#### Scenario: Observed context is not a fix link
- **WHEN** an ingest item supplies `ruleset_version` and `experiment_id`
- **THEN** CaseLoop preserves them as ingest context and MUST NOT set `linked_ruleset_version` or `linked_experiment_id`

#### Scenario: RulePilot link stored
- **WHEN** a RulePilot webhook supplies `ruleset_version`
- **THEN** the Case stores it in `linked_ruleset_version`

#### Scenario: Cluster membership stored
- **WHEN** a Case is assigned to a cluster
- **THEN** `cluster_id` references `problem_clusters.id`

### Requirement: Extended manual Case creation
CaseLoop SHALL accept optional `signalType`, `affectedPv`, `symptomTags`, `reasons`, `experimentId`, and `variantKey` on `case.create`.

#### Scenario: Manual Case with PV
- **WHEN** a user creates a Case with `affectedPv: 120`
- **THEN** the Case stores the value and participates in L1/L2 aggregation

#### Scenario: Variant key without variant id
- **WHEN** a user creates a Case with `variantKey` and no `variantId`
- **THEN** the Case is created successfully

#### Scenario: Manual dedupe by hash
- **WHEN** a manual Case has the same normalized query as an open Case but different letter case or whitespace
- **THEN** CaseLoop merges it and returns `deduped: true`

### Requirement: Case list filters
CaseLoop SHALL support filtering Cases by `cluster_id`, `source`, `variant_key`, `assignee_id`, `signal_type`, status, and severity.

#### Scenario: Cluster filter
- **WHEN** a caller lists Cases with `clusterId = "clu_01"`
- **THEN** only member Cases of that cluster are returned

#### Scenario: Assignee filter
- **WHEN** a caller lists Cases with `assigneeId = "user_01"`
- **THEN** only Cases assigned to that user are returned

#### Scenario: Combined filters
- **WHEN** a caller combines source and status filters
- **THEN** the filters are ANDed

### Requirement: Case update action
CaseLoop SHALL expose `PATCH /v1/cases/:id` and `case.update` to change `assignee_id`, `severity`, `linked_ruleset_version`, `linked_experiment_id`, and `cluster_id`.

#### Scenario: Assign owner
- **WHEN** an authorized user sets `assignee_id` to an active tenant member
- **THEN** the Case is updated and an audit entry is written

#### Scenario: Unassign owner
- **WHEN** a user sets `assignee_id` to null
- **THEN** the Case becomes unassigned

#### Scenario: Invalid assignee
- **WHEN** `assignee_id` is outside the tenant or disabled
- **THEN** CaseLoop returns `422 invalid_assignee`

#### Scenario: Move cluster
- **WHEN** a Case moves from cluster A to cluster B
- **THEN** both clusters are recomputed and the change is audited

#### Scenario: Empty update rejected
- **WHEN** `PATCH /v1/cases/:id` contains no supported field
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Server-provided allowed transitions
CaseLoop SHALL return `allowed_transitions[]` from `case.get` and `GET /v1/cases/:id`.

#### Scenario: Attributed case transitions
- **WHEN** a Case is `attributed`
- **THEN** `allowed_transitions` includes `fixing` and `triaged`

#### Scenario: Client does not infer transitions
- **WHEN** the Web UI renders status actions
- **THEN** it uses the server-provided list and does not ship a duplicate state-machine map

#### Scenario: Invalid transition response
- **WHEN** a caller requests a transition absent from the server list
- **THEN** CaseLoop returns `409 invalid_transition`

### Requirement: Snapshot trigger enumeration
CaseLoop SHALL restrict `snapshots.trigger` to `enrichment`, `manual`, and `ingest`.

#### Scenario: Enrichment snapshot
- **WHEN** the enrichment consumer captures a snapshot
- **THEN** `trigger` is `enrichment`

#### Scenario: Ingest snapshot
- **WHEN** an ingest item includes `snapshot_items`
- **THEN** CaseLoop stores a snapshot with `trigger = "ingest"`

#### Scenario: Legacy trigger rejected
- **WHEN** an action requests `trigger: "patrol"` or `"regression"`
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: External ingest snapshots
CaseLoop SHALL store externally supplied snapshot items under reserved pseudo connector identifiers without creating a search connector.

#### Scenario: QueryJudge top-k snapshot
- **WHEN** QueryJudge returns `top_k_items` for `project_id = "proj_01"`
- **THEN** CaseLoop stores them with `connectorId = "queryjudge:proj_01"` and `trigger = "ingest"`

#### Scenario: Online signal snapshot
- **WHEN** an online signal supplies `snapshot_items`
- **THEN** CaseLoop stores them with a reserved `ingest:<source>` connector id

#### Scenario: Pseudo connector is not testable
- **WHEN** the UI renders an external snapshot
- **THEN** it marks it as external and does not offer connector test actions

### Requirement: Case read model removes regression summary
CaseLoop SHALL remove `latestRegressionRun` and regression-specific fields from `case.get`.

#### Scenario: Case detail has no regression summary
- **WHEN** a client reads a Case
- **THEN** the response contains no regression run summary

#### Scenario: Verification outcome comes from status
- **WHEN** a Case was verified by TrafficLab
- **THEN** clients read `status = "verified"` instead of a regression run

## REMOVED Requirements

### Requirement: Regression-gated lifecycle and patrol-origin Cases
**Reason**: Offline evaluation belongs to QueryJudge, rule replay and sandboxing belong to RulePilot, and online verification belongs to TrafficLab. CaseLoop must not own a regression state or patrol source.
**Migration**: Map existing `pending_regression` Cases to `verified`; map legacy `webhook` to `feedback` and legacy `patrol` to `online_signal`; use TrafficLab `experiment.concluded` or manual transitions for verification.
