# Spec Delta

## Purpose

Defines the operator-facing governance workbench: dashboard metrics, cluster triage, case import, server-driven case transitions, reporting, and sister-integration administration.

## ADDED Requirements

### Requirement: Governance dashboard
CaseLoop SHALL provide `GET /v1/dashboard` and a `/dashboard` view showing open cluster count, total affected PV, root-cause distribution, source distribution, and pending verification.

#### Scenario: Dashboard loads governance metrics
- **WHEN** an authenticated user opens `/dashboard`
- **THEN** the page shows cluster counts by status, root-cause distribution, source distribution, and pending verification items

#### Scenario: Empty dashboard
- **WHEN** the tenant has no Cases or clusters
- **THEN** the page shows zero-value tiles and an empty state instead of an error

#### Scenario: Viewer access
- **WHEN** a viewer opens the dashboard
- **THEN** metrics are readable and no mutation controls are shown

### Requirement: Cluster list workbench
CaseLoop SHALL provide `/clusters` with default `affected_pv DESC` ordering, filters, and multi-select merge.

#### Scenario: Default ordering
- **WHEN** a user opens `/clusters`
- **THEN** clusters are ordered by `affected_pv` descending

#### Scenario: Filter clusters
- **WHEN** a user filters by status `attributed`, root cause `synonym`, and source `queryjudge`
- **THEN** only matching clusters are shown

#### Scenario: Merge selected clusters
- **WHEN** a user selects at least two clusters and confirms merge
- **THEN** the UI calls `POST /v1/clusters/merge` and refreshes the list

#### Scenario: Merge confirmation
- **WHEN** a user clicks merge
- **THEN** a confirmation step names the target cluster and source clusters before the request is sent

### Requirement: Cluster detail workbench
CaseLoop SHALL provide `/clusters/:id` with header metrics, root-cause panel, representative queries, split controls, linkage badges, assignee, and event timeline.

#### Scenario: Cluster header
- **WHEN** a user opens a cluster detail page
- **THEN** the header shows title, signal bucket, total `affected_pv`, Case count, status, assignee, and linkage badges

#### Scenario: Root-cause panel
- **WHEN** the cluster has an attribution
- **THEN** the panel shows the seven-category root cause, summary, confidence, evidence, and confirm or reject actions

#### Scenario: Split a case
- **WHEN** a user selects a member Case and chooses split
- **THEN** the UI asks for a new or existing target cluster and calls the split API

#### Scenario: Export cluster context
- **WHEN** a user clicks export for RulePilot
- **THEN** the UI copies or downloads the `GET /v1/clusters/:id` contract payload

#### Scenario: Event timeline
- **WHEN** the cluster has audit events
- **THEN** the page shows a bounded timeline of cluster updates, merges, splits, and webhook changes

### Requirement: Case import drawer
CaseLoop SHALL provide a CSV/JSONL import drawer on `/cases` with file selection, format detection, field preview, validation, dry run, and commit.

#### Scenario: Dry run preview
- **WHEN** an operator selects a CSV file and runs dry-run
- **THEN** the drawer shows detected columns, row counts, validation errors with line numbers, and create/merge estimates without writing data

#### Scenario: Commit import
- **WHEN** an operator confirms a valid dry run
- **THEN** the drawer submits the import and shows created, deduplicated, and invalid counts

#### Scenario: Invalid file rejected
- **WHEN** the file exceeds the size or row limit
- **THEN** the drawer shows a clear limit error and does not submit

#### Scenario: No import permission
- **WHEN** a viewer opens `/cases`
- **THEN** the import drawer is unavailable

### Requirement: Case list filters and creation fields
CaseLoop SHALL support filtering `/cases` by `cluster_id`, `source`, `variant_key`, and `assignee_id`, and SHALL allow manual creation with `variant_key`, `affected_pv`, `experiment_id`, and `symptom_tags`.

#### Scenario: Filter by cluster
- **WHEN** a user filters Cases by a cluster id
- **THEN** only member Cases are listed

#### Scenario: Create enriched manual Case
- **WHEN** a user creates a Case with `variant_key`, `affected_pv`, `experiment_id`, and symptom tags
- **THEN** the Case stores those values and returns `deduped` when L1 merges it

#### Scenario: Legacy variant id not required
- **WHEN** a user supplies `variant_key` without `variant_id`
- **THEN** Case creation succeeds

### Requirement: Server-driven Case detail
CaseLoop SHALL return `allowed_transitions[]` from the server and the `/cases/:id` page MUST use it instead of a local state machine.

#### Scenario: Allowed transitions shown
- **WHEN** a Case is `attributed`
- **THEN** the detail page shows only the transitions returned by the server

#### Scenario: Invalid transition hidden
- **WHEN** a transition is not allowed for the current status
- **THEN** the UI does not render a control for it

#### Scenario: Assign owner from detail
- **WHEN** a user changes the assignee on the Case detail page
- **THEN** the page calls `PATCH /v1/cases/:id` and refreshes the Case

#### Scenario: Move Case to cluster
- **WHEN** a user changes the Case cluster
- **THEN** the page calls `PATCH /v1/cases/:id` and shows the new cluster link

#### Scenario: Regression card removed
- **WHEN** a user opens a Case detail page
- **THEN** no regression run card or local regression action is shown

### Requirement: Reporting form fields
CaseLoop SHALL accept optional `variant_key`, `experiment_id`, `symptom_tags`, and `affected_pv` on `/report`.

#### Scenario: Report with context
- **WHEN** a customer support user submits a report with an experiment id and affected PV
- **THEN** the created or merged Case stores that context and opens its detail page

#### Scenario: Minimal report
- **WHEN** a user submits only a query
- **THEN** the report succeeds with default severity and zero affected PV

### Requirement: Integration administration page
CaseLoop SHALL provide `/admin/integrations` for QueryJudge, RulePilot, TrafficLab, and ingest token management, and SHALL redirect the legacy `/admin/qj-integration` path.

#### Scenario: Configure a link
- **WHEN** an admin saves a TrafficLab endpoint and secret
- **THEN** the page shows the link as configured with `has_token: true`

#### Scenario: Secret never displayed
- **WHEN** an admin reloads the page
- **THEN** no plaintext token or secret is rendered

#### Scenario: Generate ingest token
- **WHEN** an admin creates an ingest token
- **THEN** the page displays it once with a copy action and later shows only its prefix

#### Scenario: Legacy path redirect
- **WHEN** a user opens `/admin/qj-integration`
- **THEN** the router redirects to `/admin/integrations`

### Requirement: LLM provider purposes
CaseLoop SHALL limit the LLM provider purpose selector to `attribution`, `embedding`, and `clustering`.

#### Scenario: Purpose options
- **WHEN** an admin opens `/admin/llm-providers`
- **THEN** only `attribution`, `embedding`, and `clustering` are offered

#### Scenario: Legacy purpose displayed safely
- **WHEN** a migrated provider had a legacy purpose
- **THEN** the page shows its mapped purpose and does not offer the legacy value

### Requirement: Workbench degradation states
CaseLoop SHALL show explicit non-blocking states when LLM, Embedding, search connector, or sister links are unavailable.

#### Scenario: No LLM configured
- **WHEN** a cluster has no attribution and no LLM provider exists
- **THEN** the cluster page shows a manual attribution prompt instead of an error

#### Scenario: No connector configured
- **WHEN** a Case has no snapshots because no search connector exists
- **THEN** the Case detail shows an enrichment-skipped hint

#### Scenario: Integration unavailable
- **WHEN** a sister link is disabled
- **THEN** the integrations page marks it disabled and the related workbench remains usable

### Requirement: Patrol UI removal
CaseLoop SHALL remove the `/patrol` route, navigation entry, page, and patrol-specific dashboard widgets.

#### Scenario: Patrol route unavailable
- **WHEN** a user navigates to `/patrol`
- **THEN** the application returns the not-found experience and no patrol data is requested

#### Scenario: Navigation cleaned
- **WHEN** a user views the main navigation
- **THEN** no patrol item is present and clusters are available instead
