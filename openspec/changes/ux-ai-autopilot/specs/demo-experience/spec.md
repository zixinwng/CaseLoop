# Spec Delta

## Purpose

Defines the deterministic demo experience for cluster-level attribution: an offline LLM fixture that answers the cluster prompt, seeded scenarios for pending review and merge suggestions, and a local RulePilot handoff mock.

## ADDED Requirements

### Requirement: Demo cluster attribution works end to end

CaseLoop's demo LLM fixture SHALL return a schema-valid cluster attribution for the cluster prompt, and seeded demo data SHALL exercise pending attribution, merge suggestions, recommendations, and handoff without external services.

#### Scenario: Cluster prompt returns valid JSON
- **WHEN** the demo fixture receives the cluster root-cause system prompt and a fenced cluster payload
- **THEN** it returns title, a valid root-cause category, summary, confidence, real evidence references, a recommendation, and suggested merge ids that pass `clusterAttributionSchema`

#### Scenario: Case prompt stays unchanged
- **WHEN** the fixture receives the case-level attribution prompt
- **THEN** it still returns the existing case attribution shape and category mapping

#### Scenario: Output is deterministic and offline
- **WHEN** the same prompt is sent twice with the same payload
- **THEN** the fixture returns byte-identical JSON and makes no network call

#### Scenario: Seeded clusters cover review states
- **WHEN** the demo data is reset
- **THEN** at least one open cluster has an AI root cause awaiting confirmation, one open cluster has no attribution for a forced run, and one valid merge-suggestion pair exists

#### Scenario: Demo reset is idempotent
- **WHEN** the demo reset runs twice
- **THEN** clusters, handoffs, links, and cases are rebuilt without duplicate rows

#### Scenario: Demo handoff reaches a local mock
- **WHEN** an operator pushes a demo cluster
- **THEN** the seeded RulePilot link targets the same-origin demo mock, which returns `202` with a workbench URL and no external request is made
