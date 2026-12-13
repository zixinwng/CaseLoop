# Spec Delta

## Purpose

Defines how CaseLoop stores and manages sister-system links for QueryJudge, RulePilot, TrafficLab, and external ingest credentials while never exposing secrets through APIs or UI.

## ADDED Requirements

### Requirement: Unified sister link storage
CaseLoop SHALL store sister-system configuration in `sister_links` with `id`, `tenant_id`, `type`, `name`, `endpoint`, encrypted token, JSON config, and enabled state.

#### Scenario: Create QueryJudge link
- **WHEN** an admin creates a link with `type = "queryjudge"`
- **THEN** CaseLoop stores it with an encrypted token and returns `has_token: true`

#### Scenario: Multiple types coexist
- **WHEN** a tenant configures one QueryJudge, one RulePilot, and one TrafficLab link
- **THEN** all three are listed independently and only enabled links are used for webhook resolution

#### Scenario: Tenant isolation
- **WHEN** a user lists links
- **THEN** only links for the actor's tenant are returned

### Requirement: Secret encryption and masking
CaseLoop SHALL encrypt link tokens and webhook secrets with AES-256-GCM and MUST never return plaintext secret values from read APIs.

#### Scenario: Read API masks token
- **WHEN** an admin reads a configured link
- **THEN** the response contains `has_token: true` and no token or secret value

#### Scenario: Missing credential key
- **WHEN** `CREDENTIAL_KEY` is missing or malformed and a token-bearing link is created or read
- **THEN** CaseLoop returns `503 encryption_not_configured` and stores no plaintext

#### Scenario: Token rotation
- **WHEN** an admin submits a new token for an existing link
- **THEN** the new ciphertext replaces the old one and the old secret is no longer valid

#### Scenario: Omitted token keeps ciphertext
- **WHEN** an update omits the token field
- **THEN** CaseLoop keeps the existing ciphertext unchanged

### Requirement: QueryJudge link configuration
CaseLoop SHALL store QueryJudge `project_id` and optional default low-score threshold in `config_json`.

#### Scenario: Default threshold used
- **WHEN** a QueryJudge webhook omits `low_score_max_score`
- **THEN** the pull uses `config_json.default_max_score` or `1.5`

#### Scenario: Duplicate enabled project id
- **WHEN** a tenant already has an enabled QueryJudge link for `project_id = "proj_01"` and creates another
- **THEN** CaseLoop rejects the change with `422 invalid_params`

#### Scenario: Legacy configuration migrated
- **WHEN** an existing `qj_integrations` row is migrated
- **THEN** its base URL, token, and project id become a QueryJudge `sister_links` row with default threshold `1.5`

### Requirement: RulePilot and TrafficLab link configuration
CaseLoop SHALL store RulePilot and TrafficLab HMAC secrets and optional behavior flags in `config_json`.

#### Scenario: TrafficLab all-decisions flag
- **WHEN** a TrafficLab link sets `all_decisions: true`
- **THEN** non-terminal experiment conclusions are recorded without status changes

#### Scenario: TrafficLab auto-close flag
- **WHEN** a TrafficLab link sets `auto_close_verified: true`
- **THEN** rollout can close verified Cases and clusters

#### Scenario: RulePilot secret
- **WHEN** an admin saves a RulePilot link with a secret
- **THEN** inbound RulePilot webhooks can resolve the tenant and verify signatures

### Requirement: Ingest token generation
CaseLoop SHALL let an admin create a standard API token scoped to `cases:ingest` from the integrations page and MUST show the plaintext token only once.

#### Scenario: Create ingest token
- **WHEN** an admin generates an ingest token
- **THEN** CaseLoop returns the token once and later lists only its prefix and scopes

#### Scenario: Revoke ingest token
- **WHEN** an admin revokes the token
- **THEN** subsequent ingest requests using it return `401`

#### Scenario: Existing token scopes unaffected
- **WHEN** a tenant already has action-scoped tokens such as `case.*`
- **THEN** those tokens keep working under their existing rules

### Requirement: Sister link admin API
CaseLoop SHALL expose `sisterLink.list`, `sisterLink.create`, `sisterLink.update`, and `sisterLink.delete` actions for tenant administrators.

#### Scenario: Non-admin denied
- **WHEN** a member or viewer calls a sister-link admin action
- **THEN** CaseLoop returns `403 forbidden`

#### Scenario: Delete disables resolution
- **WHEN** an admin deletes the only TrafficLab link
- **THEN** later TrafficLab webhooks return `401 invalid_signature` and local workflows continue

#### Scenario: Disable without delete
- **WHEN** an admin sets `enabled: false`
- **THEN** the link is retained for audit but excluded from pull and webhook resolution

### Requirement: Sister link validation
CaseLoop SHALL validate link type, endpoint syntax, required config fields, and unique enabled QueryJudge project ids before persisting.

#### Scenario: Invalid endpoint
- **WHEN** a link endpoint is not an absolute `http` or `https` URL
- **THEN** CaseLoop returns `422 invalid_params`

#### Scenario: Unknown type
- **WHEN** a link uses a type outside `queryjudge`, `rulepilot`, `trafficlab`
- **THEN** CaseLoop returns `422 invalid_params`

#### Scenario: Missing QueryJudge project id
- **WHEN** a QueryJudge link omits `config_json.project_id`
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Sister integration audit
CaseLoop SHALL audit every create, update, delete, enable, disable, and token rotation without logging secret material.

#### Scenario: Link update audited
- **WHEN** an admin changes a TrafficLab secret
- **THEN** `audit_logs` records `sisterLink.update` with the link id and changed field names but no secret value

#### Scenario: Token creation audited
- **WHEN** an admin creates an ingest token
- **THEN** `audit_logs` records the token id and scope without the plaintext token

### Requirement: Sister integration degradation
CaseLoop SHALL keep manual reporting, CSV/JSONL import, clustering, attribution, and manual closure usable when no sister links are configured.

#### Scenario: Fresh standalone tenant
- **WHEN** a tenant has no sister links
- **THEN** the integrations page shows an empty state and all local governance pages remain usable

#### Scenario: Encryption unavailable
- **WHEN** `CREDENTIAL_KEY` is unavailable
- **THEN** only secret-bearing link operations fail closed; no local Case data is lost
