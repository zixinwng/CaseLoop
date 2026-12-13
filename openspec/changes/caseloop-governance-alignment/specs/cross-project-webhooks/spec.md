# Spec Delta

## Purpose

Defines the signed, replay-safe inbound Webhook contract that lets RulePilot and TrafficLab close the CaseLoop loop without exposing cross-tenant state or requiring CaseLoop to run their workflows.

## ADDED Requirements

### Requirement: Common webhook signature protocol
CaseLoop SHALL verify inbound webhooks with HMAC-SHA256 over the raw request body using `x-searchlab-signature: sha256=<hex>` or the provider-specific legacy header.

#### Scenario: SearchLab signature accepted
- **WHEN** a request carries a valid `x-searchlab-signature` over the raw body
- **THEN** CaseLoop accepts the request for the resolved tenant

#### Scenario: TrafficLab legacy header accepted
- **WHEN** a request carries valid `x-trafficlab-signature`, `x-trafficlab-event`, and `x-trafficlab-delivery-id`
- **THEN** CaseLoop accepts it under the same idempotency and state rules

#### Scenario: Invalid signature rejected
- **WHEN** the signature does not match the configured secret
- **THEN** CaseLoop returns `401 invalid_signature` and changes no data

#### Scenario: Raw body is verified
- **WHEN** the JSON body is parsed and reserialized before verification
- **THEN** verification MUST fail or MUST NOT be used; only the original bytes are valid input

### Requirement: Webhook delivery idempotency
CaseLoop SHALL require a unique delivery id and MUST process each `(tenant_id, provider, delivery_id)` at most once.

#### Scenario: Duplicate delivery
- **WHEN** the same provider and delivery id arrive twice
- **THEN** the second request returns `200 { duplicate: true }` without side effects

#### Scenario: Missing delivery id
- **WHEN** a webhook omits the delivery id header
- **THEN** CaseLoop returns `400 missing_delivery_id`

#### Scenario: Payload hash mismatch
- **WHEN** a delivery id is reused with a different payload hash
- **THEN** CaseLoop returns `409 payload_mismatch`

#### Scenario: Delivery retention
- **WHEN** a processed delivery is older than seven days
- **THEN** the cleanup job may remove it; within seven days duplicate detection MUST remain effective

### Requirement: Webhook tenant resolution
CaseLoop SHALL resolve the tenant from enabled sister links without trusting a tenant identifier in the payload.

#### Scenario: QueryJudge project mapping
- **WHEN** a QueryJudge payload contains `project_id` matching one enabled QueryJudge link
- **THEN** CaseLoop uses that link's tenant and secret

#### Scenario: Signature scan fallback
- **WHEN** no unique project mapping exists
- **THEN** CaseLoop checks enabled links of the provider type with constant-time comparison and accepts exactly one matching tenant

#### Scenario: Ambiguous secret
- **WHEN** the same secret matches links in more than one tenant
- **THEN** CaseLoop returns `409 ambiguous_link` and applies no changes

#### Scenario: Unknown link
- **WHEN** no enabled link matches the provider and signature
- **THEN** CaseLoop returns `401 invalid_signature`

### Requirement: RulePilot ruleset.published
CaseLoop SHALL consume `ruleset.published` and link the published ruleset version to the referenced clusters and Cases.

#### Scenario: Published version links clusters
- **WHEN** RulePilot posts `ruleset.published` with `ruleset_version: "rp-main-v13"` and `cluster_ids: ["clu_01"]`
- **THEN** `clu_01` and its member Cases receive `linked_ruleset_version = "rp-main-v13"`

#### Scenario: Published version advances status
- **WHEN** a linked cluster or Case is `open` or `attributed`
- **THEN** CaseLoop advances it to `fixing` and writes a transition event

#### Scenario: Explicit case ids included
- **WHEN** the payload contains `case_ids` outside the listed clusters
- **THEN** those Cases are linked and advanced under the same rules

#### Scenario: Published is idempotent
- **WHEN** the same `ruleset.published` delivery is replayed
- **THEN** no duplicate transition or audit entry is produced

### Requirement: RulePilot ruleset.rolled_back
CaseLoop SHALL consume `ruleset.rolled_back` and return the affected clusters and Cases to `attributed` while keeping the linked version for traceability.

#### Scenario: Rollback returns to attributed
- **WHEN** RulePilot posts `ruleset.rolled_back` for a version linked to `fixing` Cases and clusters
- **THEN** those Cases and clusters become `attributed`

#### Scenario: Closed items stay closed
- **WHEN** a linked Case or cluster is already `closed`
- **THEN** rollback does not reopen it automatically and records the event

#### Scenario: Linked version retained
- **WHEN** rollback completes
- **THEN** `linked_ruleset_version` remains populated for audit and future relinking

### Requirement: TrafficLab experiment.concluded trigger
CaseLoop SHALL act on `experiment.concluded` only when `human_confirmed` is true and `decision` is `rollout` or `rollback`, unless the link explicitly subscribes to all decisions.

#### Scenario: Confirmed rollout accepted
- **WHEN** TrafficLab posts `decision: "rollout"` and `human_confirmed: true`
- **THEN** CaseLoop applies rollout behavior

#### Scenario: Unconfirmed conclusion ignored
- **WHEN** `human_confirmed` is false
- **THEN** CaseLoop records the delivery but changes no Case or cluster status

#### Scenario: Non-terminal decision ignored
- **WHEN** `decision` is `extend` or `investigate` and the link does not set `all_decisions`
- **THEN** CaseLoop changes no status

#### Scenario: All decisions only records
- **WHEN** the link sets `all_decisions: true` and the decision is non-terminal
- **THEN** CaseLoop records the event without changing status

### Requirement: TrafficLab rollout closure
CaseLoop SHALL mark linked clusters and Cases as `verified` on rollout and optionally close them when the link enables automatic closure.

#### Scenario: Rollout verifies linked items
- **WHEN** `decision` is `rollout` and `experiment_id` matches `linked_experiment_id`
- **THEN** matching Cases and clusters become `verified` and a verification event is recorded

#### Scenario: Ruleset version matching
- **WHEN** no Case matches `linked_experiment_id` but some match `linked_ruleset_version`
- **THEN** those Cases and clusters are updated under the same rollout rules

#### Scenario: Auto close enabled
- **WHEN** the link sets `auto_close_verified: true`
- **THEN** verified Cases and clusters advance to `closed`

#### Scenario: Auto close disabled
- **WHEN** the link does not set `auto_close_verified`
- **THEN** items remain `verified` for human closure

### Requirement: TrafficLab rollback rework
CaseLoop SHALL return linked clusters and Cases to `attributed` on rollback, including items already `closed`.

#### Scenario: Rollback from fixing
- **WHEN** a linked Case is `fixing` and the experiment rolls back
- **THEN** the Case becomes `attributed`

#### Scenario: Rollback from closed
- **WHEN** a linked Case is `closed` and the experiment rolls back
- **THEN** CaseLoop records an `experiment_rollback` transition and sets the Case to `attributed`

#### Scenario: Rollback is audited
- **WHEN** any rollback status change occurs
- **THEN** a `case_events` transition and an `audit_logs` entry are written

### Requirement: Unknown webhook events
CaseLoop SHALL accept unknown event types without applying state changes and MUST return a successful acknowledgement after idempotency recording.

#### Scenario: Unknown event acknowledged
- **WHEN** a signed webhook carries an event type CaseLoop does not implement
- **THEN** CaseLoop returns `200 { ignored: true }` and records the delivery

#### Scenario: Unknown event does not mutate
- **WHEN** an unknown event references real cluster ids
- **THEN** no cluster or Case status changes

### Requirement: Webhook failure semantics
CaseLoop SHALL NOT roll back sender-side transactions and MUST make local state changes atomic with delivery recording.

#### Scenario: RulePilot state write fails
- **WHEN** a RulePilot state update fails inside the transaction
- **THEN** the delivery row is not committed and the sender may retry

#### Scenario: QueryJudge pull fails after acknowledgement
- **WHEN** the queued QueryJudge pull exhausts retries
- **THEN** the delivery remains recorded, manual sync can re-pull the round, and no partial duplicate PV is created

#### Scenario: Processing error
- **WHEN** an unexpected server error occurs before commit
- **THEN** CaseLoop returns `503` and does not report success

### Requirement: Webhook standalone degradation
CaseLoop SHALL keep all local Badcase and cluster operations available when RulePilot or TrafficLab links are absent.

#### Scenario: No RulePilot link
- **WHEN** a RulePilot webhook arrives and no RulePilot link is enabled
- **THEN** CaseLoop returns `401 invalid_signature` and local manual workflows remain available

#### Scenario: No TrafficLab link
- **WHEN** no TrafficLab link exists
- **THEN** users can still verify and close Cases and clusters manually

### Requirement: Webhook audit
CaseLoop SHALL write an audit entry for every accepted webhook that mutates state, including provider, event type, delivery id, and affected ids.

#### Scenario: Published audit
- **WHEN** `ruleset.published` updates ten Cases
- **THEN** `audit_logs` contains a `webhook.rulepilot` entry with the delivery id and affected identifiers

#### Scenario: Duplicate audit suppression
- **WHEN** a duplicate delivery is ignored
- **THEN** no second mutation audit entry is written
