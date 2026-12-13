# Spec Delta

## ADDED Requirements

### Requirement: Ingest scope grammar
CaseLoop SHALL accept API token scopes of the form `*`, `<namespace>.*`, `<namespace>.<action>`, and `<namespace>:<permission>`, including `cases:ingest`.

#### Scenario: Create ingest token
- **WHEN** a user creates a token with `scopes: ["cases:ingest"]`
- **THEN** the token is stored and later returned as a scoped token summary

#### Scenario: Ingest scope allows ingest
- **WHEN** a token with `cases:ingest` calls `POST /v1/ingest/badcases` or `POST /v1/cases/import`
- **THEN** the request is authorized

#### Scenario: Ingest scope does not allow case mutation
- **WHEN** a token with only `cases:ingest` calls `case.transition` or `cluster.merge`
- **THEN** CaseLoop returns `403 token_scope_denied`

#### Scenario: Invalid scope rejected
- **WHEN** a token scope contains unsupported characters or a malformed colon scope
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Action and REST scope mapping
CaseLoop SHALL map contract permission scopes to their action equivalents without widening access.

#### Scenario: Ingest action alias
- **WHEN** a token with `cases:ingest` calls the `case.ingest` or `case.import` action
- **THEN** the scope check passes through the documented alias

#### Scenario: Cluster scopes
- **WHEN** a token has `cluster.*`
- **THEN** it may call `cluster.list`, `cluster.get`, `cluster.update`, `cluster.merge`, `cluster.split`, and `cluster.recluster`

#### Scenario: Exact cluster scope
- **WHEN** a token has only `cluster.list`
- **THEN** it may call `cluster.list` but not `cluster.merge`

### Requirement: Scope check precedes trust
CaseLoop SHALL check token scopes before evaluating trust policy or action permissions.

#### Scenario: Scope denied first
- **WHEN** a token lacks the required scope and the action would also require confirmation
- **THEN** CaseLoop returns `403 token_scope_denied` without prompting for trust

#### Scenario: Human session unaffected
- **WHEN** a human session user calls an action
- **THEN** existing role permissions and trust rules apply as before

### Requirement: Webhook credentials are not session credentials
CaseLoop SHALL authenticate webhook requests only with configured sister-link secrets or scoped ingest tokens, never with browser session cookies.

#### Scenario: Cookie cannot authorize webhook
- **WHEN** a request to a webhook endpoint carries only a session cookie
- **THEN** CaseLoop returns `401 invalid_signature`

#### Scenario: Scoped token cannot bypass HMAC webhook
- **WHEN** a token-scoped request targets `/v1/webhooks/rulepilot` without a valid signature
- **THEN** CaseLoop returns `401 invalid_signature`

### Requirement: Ingest token audit
CaseLoop SHALL audit creation, rotation, and revocation of tokens scoped to `cases:ingest` without storing plaintext.

#### Scenario: Create audited
- **WHEN** an ingest token is created
- **THEN** `audit_logs` records the token id and `cases:ingest` scope

#### Scenario: Revoke audited
- **WHEN** an ingest token is revoked
- **THEN** the audit log records the revocation and later ingest requests fail

### Requirement: Tenant resolution cannot be spoofed
CaseLoop SHALL derive tenant identity from the authenticated actor or the matched sister-link signature and MUST ignore tenant identifiers supplied in request bodies.

#### Scenario: Body tenant ignored
- **WHEN** an ingest body contains a `tenant_id` field for another tenant
- **THEN** CaseLoop ignores it and writes under the authenticated tenant

#### Scenario: Cross-tenant id rejected
- **WHEN** a request references a Case or cluster from another tenant
- **THEN** CaseLoop returns `404 not_found` or `422 invalid_params`
