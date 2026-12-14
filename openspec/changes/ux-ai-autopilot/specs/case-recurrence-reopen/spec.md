# Spec Delta

## Purpose

Defines how CaseLoop treats a new observation that matches an already closed problem: the closed case is reopened as a recurrence and the new observation is merged instead of creating a duplicate problem.

## ADDED Requirements

### Requirement: Closed problem reopens on recurrence

CaseLoop SHALL, when a new observation matches the tenant and `query_hash` of a closed case and no open case exists, reopen the most recently closed case as `reopened` and merge the observation instead of creating a duplicate case.

#### Scenario: Ingest reopens the closed case
- **WHEN** ingest receives a query whose only matching case is closed
- **THEN** CaseLoop reuses that case id, sets `status = "reopened"`, increments `recurrence_count`, merges PV and occurrence counts, and creates no second case

#### Scenario: Ingest response distinguishes reopen
- **WHEN** one item reopens a closed case
- **THEN** the response reports it as deduplicated and includes `reopened: 1` without changing the existing `ingested`, `deduplicated`, or `cluster_ids` semantics

#### Scenario: Manual create reopens the closed case
- **WHEN** `case.create` receives a query whose only matching case is closed
- **THEN** it returns the existing case id with `deduped: true` and status `reopened`

#### Scenario: Closed cluster is detached for re-clustering
- **WHEN** the reopened case belonged to a cluster whose status is `closed`
- **THEN** CaseLoop clears the case's `cluster_id`, re-runs L2 assignment, and returns any new cluster id

#### Scenario: Active cluster aggregates are recomputed
- **WHEN** the reopened case belonged to a non-closed cluster
- **THEN** CaseLoop keeps the link and recomputes the cluster's `affected_pv` and `case_count`

#### Scenario: Concurrent observations reopen exactly once
- **WHEN** two ingest workers process the same closed query concurrently
- **THEN** exactly one transition to `reopened` is written, one observation merges into it, and no duplicate case is created

#### Scenario: Reopen is auditable
- **WHEN** the automatic reopen commits
- **THEN** CaseLoop writes a `closed → reopened` timeline event, an `ingest_reopen` evidence event, and a system `case.reopen` audit entry

#### Scenario: Import and QueryJudge sync inherit the behavior
- **WHEN** CSV/JSONL import or QueryJudge low-score sync observes a closed query
- **THEN** the same reopen and merge behavior applies and the import totals include the reopened count
