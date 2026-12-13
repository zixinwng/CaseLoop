# Spec Delta

## ADDED Requirements

### Requirement: Case-level attribution remains
CaseLoop SHALL retain case-level attribution actions, Playbook execution, and `llmProvider.*` management for human and agent root-cause hypotheses.

#### Scenario: Submit attribution
- **WHEN** a member submits a hypothesis for a Case
- **THEN** CaseLoop stores it as a `proposed` attribution

#### Scenario: Confirm attribution
- **WHEN** a user confirms a proposed attribution
- **THEN** the Case moves to `attributed` and the attribution becomes `confirmed`

#### Scenario: Reject attribution
- **WHEN** a user rejects a proposed attribution
- **THEN** the Case returns to `triaged` and the attribution becomes `rejected`

### Requirement: Attribution evidence is case-scoped
CaseLoop SHALL build attribution evidence only from snapshots attached to the Case being attributed.

#### Scenario: Case snapshots used
- **WHEN** attribution runs for a Case
- **THEN** it reads that Case's snapshots grouped by connector and query

#### Scenario: Case-less legacy snapshot excluded
- **WHEN** a case-less snapshot exists for the same query but belongs to no Case
- **THEN** attribution MUST NOT include it

#### Scenario: Corrupt snapshot degrades
- **WHEN** a snapshot's item JSON is corrupt
- **THEN** the evidence step fails with a readable reason instead of silently returning an empty result

### Requirement: LLM provider purposes
CaseLoop SHALL restrict `llm_providers.purpose` to `attribution`, `embedding`, and `clustering`.

#### Scenario: Attribution provider selected
- **WHEN** an attribution run needs an LLM
- **THEN** it uses the earliest enabled provider with `purpose = "attribution"`

#### Scenario: Embedding provider selected
- **WHEN** L2 clustering needs vectors
- **THEN** it uses the earliest enabled provider with `purpose = "embedding"`

#### Scenario: Legacy purpose rejected
- **WHEN** a caller creates a provider with a legacy purpose
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Attribution remains available without patrol
CaseLoop SHALL allow attribution, playbooks, and LLM provider management with no patrol task, patrol run, or patrol hit data present.

#### Scenario: Manual case attribution
- **WHEN** a manually created Case enters `triaged`
- **THEN** attribution can run from its own snapshots and timeline

#### Scenario: No snapshots
- **WHEN** a Case has no snapshots and no search connector
- **THEN** attribution records a clear skipped or failed step and does not crash

## REMOVED Requirements

### Requirement: Automated search patrol engine
**Reason**: Periodic search evaluation, rule-hit detection, and LLM relevance scoring duplicate QueryJudge's measurement and discovery responsibilities and cause architectural boundary drift.
**Migration**: Schedule query-set evaluations in QueryJudge and ingest low-score results through `POST /v1/ingest/badcases`, QueryJudge sync, or the `round.completed` webhook.
