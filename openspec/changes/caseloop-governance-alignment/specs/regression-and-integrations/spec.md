# Spec Delta

## ADDED Requirements

### Requirement: QueryJudge client is read-only
CaseLoop SHALL use QueryJudge only through `GET /v1/rounds/:round_id/low-score-queries` and MUST NOT create rounds, import results, start rounds, or poll metrics.

#### Scenario: Low-score pull
- **WHEN** CaseLoop syncs a QueryJudge round
- **THEN** it calls only the low-score queries endpoint with `max_score`, `limit`, and `cursor`

#### Scenario: No round creation
- **WHEN** CaseLoop processes a QueryJudge notification
- **THEN** it does not call round create, import-results, start, progress, or metrics endpoints

#### Scenario: Error mapping
- **WHEN** QueryJudge returns an error
- **THEN** CaseLoop maps it to a local ingest error and does not alter Case status

### Requirement: External client surfaces remain
CaseLoop SHALL keep `@caseloop/api-client`, the `cl` CLI, and the `caseloop-mcp` server as supported clients over the action catalog.

#### Scenario: Action catalog drives MCP
- **WHEN** the MCP server starts
- **THEN** it builds tools from `GET /v1/actions/meta` and exposes only currently registered actions

#### Scenario: Removed actions disappear
- **WHEN** patrol and regression actions are removed from the registry
- **THEN** no `cl_patrol*` or `cl_regression*` tool is registered

#### Scenario: New cluster tools
- **WHEN** cluster actions are registered
- **THEN** MCP exposes `cl_cluster_list` and `cl_cluster_get`

### Requirement: CLI parity with new workflows
The `cl` CLI SHALL support cluster listing and detail, ingestion, import, and QueryJudge sync.

#### Scenario: Cluster list
- **WHEN** a user runs `cl cluster list --status attributed`
- **THEN** the CLI prints matching clusters

#### Scenario: Ingest file
- **WHEN** a user runs `cl ingest --file payload.json` with a valid payload
- **THEN** the CLI submits the batch and prints `ingested`, `deduplicated`, and `cluster_ids`

#### Scenario: Import dry run
- **WHEN** a user runs `cl import --file cases.csv --format csv --dry-run`
- **THEN** the CLI prints validation and preview counts without writing data

#### Scenario: QueryJudge sync
- **WHEN** a user runs `cl qj sync --round-id rnd_01`
- **THEN** the CLI pulls and ingests low-score queries or prints the configuration error

## REMOVED Requirements

### Requirement: Built-in rule replay and QueryJudge regression orchestrator
**Reason**: Rule replay and sandbox preview belong to RulePilot, offline relevance evaluation belongs to QueryJudge, and online verification belongs to TrafficLab. A custom QJ polling state machine inside CaseLoop duplicates those responsibilities.
**Migration**: Use RulePilot sandbox simulation for rule diffs, TrafficLab for online AB verification, QueryJudge for offline baselines, and TrafficLab `experiment.concluded` for CaseLoop closure.

### Requirement: Tenant QueryJudge integration storage
**Reason**: The single-row encrypted QueryJudge configuration is replaced by the unified `sister_links` model shared by QueryJudge, RulePilot, and TrafficLab.
**Migration**: Move the existing base URL, token, and project id into a `sister_links` row of type `queryjudge`; drop unused round-creation settings and use `config_json.default_max_score` for pulls.
