# Spec Delta

## Purpose

Defines CaseLoop's AI cluster autopilot: structured L3 recommendations and merge suggestions, operator attention queues, forced attribution runs, and one-click handoff to RulePilot with auditable, standalone-safe delivery.

## ADDED Requirements

### Requirement: Cluster AI recommendations are persisted and exposed

CaseLoop SHALL persist the L3 cluster attribution's `recommendation` and `suggested_merge_cluster_ids` on the cluster and expose them in cluster list and detail responses; audit logs SHALL remain a trace rather than the only source of truth.

#### Scenario: Valid attribution stores recommendation and suggestions
- **WHEN** L3 returns a valid payload with a recommendation and two suggested cluster ids
- **THEN** the cluster row stores both values and `GET /v1/clusters/:cluster_id` returns them

#### Scenario: Invalid attribution writes nothing
- **WHEN** L3 returns a category outside the seven allowed values
- **THEN** the cluster's root cause, recommendation, and suggestions remain unchanged and `cluster.attribution_failed` is audited

#### Scenario: Stale suggestions are filtered on read
- **WHEN** a suggested cluster was deleted, closed, or belongs to another tenant
- **THEN** the read model omits that id without failing the request or mutating storage

#### Scenario: Suggestions never merge automatically
- **WHEN** a cluster has one or more suggested merge targets
- **THEN** no merge occurs until a human or an explicit merge API call triggers it

#### Scenario: Manual edit can replace or clear suggestions
- **WHEN** an operator PATCHes `recommendation` or `suggested_merge_cluster_ids`, including `null`
- **THEN** CaseLoop stores or clears the values and records the change in `audit_logs`

### Requirement: AI attention queues and forced attribution

CaseLoop SHALL expose pending-attribution, merge-suggestion, and handoff attention counts, allow cluster listing to filter by them, and allow an operator to force one L3 attribution pass for a cluster.

#### Scenario: Dashboard reports attention counts
- **WHEN** the tenant has open clusters with root causes, clusters with valid suggestions, and sent handoffs without a linked ruleset
- **THEN** `GET /v1/dashboard` returns matching `pending_attribution_clusters`, `merge_suggestion_clusters`, and `handoff_sent_clusters` values

#### Scenario: Cluster list filters by attention
- **WHEN** a caller requests `GET /v1/clusters?attention=merge_suggestion`
- **THEN** only clusters with at least one valid merge suggestion are returned and default ordering stays `affected_pv DESC`

#### Scenario: Forced attribution bypasses the threshold
- **WHEN** an operator runs attribution on an open cluster with two member cases
- **THEN** exactly one cluster attribution message is enqueued even though the case count is neither one nor the threshold

#### Scenario: Missing queue degrades without mutation
- **WHEN** the attribution queue is not configured
- **THEN** the action returns `{ "enqueued": false }` and the cluster remains unchanged

#### Scenario: Viewer cannot force attribution
- **WHEN** a viewer calls the forced attribution endpoint
- **THEN** CaseLoop returns `403 forbidden` and enqueues nothing

### Requirement: One-click RulePilot cluster handoff

CaseLoop SHALL provide a one-click cluster handoff that sends the contract cluster context, recommendation, and merge suggestions to the configured RulePilot link, records each attempt, and degrades safely when no link exists.

#### Scenario: Push sends a signed handoff
- **WHEN** an enabled RulePilot link exists and an operator pushes a cluster
- **THEN** CaseLoop sends `POST <endpoint>/v1/webhooks/caseloop` with `x-searchlab-event: cluster.handoff`, an HMAC signature, a delivery id, and the cluster payload

#### Scenario: Successful push is recorded
- **WHEN** the receiver returns `202` with an optional workbench URL
- **THEN** CaseLoop stores a `sent` handoff and the cluster detail exposes its status and URL

#### Scenario: Missing link fails closed
- **WHEN** no enabled RulePilot link, endpoint, or secret exists
- **THEN** CaseLoop returns `409 integration_not_configured` and makes no outbound request

#### Scenario: Upstream failure leaves the cluster unchanged
- **WHEN** the receiver times out or returns a non-2xx status
- **THEN** CaseLoop returns `502 upstream_error`, records a `failed` handoff with the error code, and does not change cluster status or linkage

#### Scenario: Idempotent retry reuses the handoff
- **WHEN** a caller retries with the same `Idempotency-Key`
- **THEN** CaseLoop returns the existing `sent` handoff without resending, or retries a `failed` handoff with the same delivery id for receiver-side deduplication

#### Scenario: Viewer cannot push
- **WHEN** a viewer calls the push endpoint
- **THEN** CaseLoop returns `403 forbidden` and writes no handoff
