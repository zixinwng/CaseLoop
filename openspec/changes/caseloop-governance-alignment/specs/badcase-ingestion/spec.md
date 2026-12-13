# Spec Delta

## Purpose

Defines how CaseLoop receives Badcases from every supported source, normalizes queries into one canonical hash, deduplicates observations, and ingests QueryJudge low-score results without requiring QueryJudge to be online.

## ADDED Requirements

### Requirement: Canonical query hash
CaseLoop SHALL compute `query_hash` as `sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))` and MUST return 64 lowercase hexadecimal characters.

#### Scenario: Unicode and whitespace normalization
- **WHEN** the raw query is `"  ＡＢＣ  "`
- **THEN** the normalized value is `abc` and `query_hash` is `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`

#### Scenario: Cross-project hash agreement
- **WHEN** two systems receive the same raw query `"  iPhone 16  Pro  "`
- **THEN** both MUST produce `db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307`

### Requirement: Unified Badcase ingest endpoint
CaseLoop SHALL expose `POST /v1/ingest/badcases` for single or batch items with a maximum of 200 items per request.

#### Scenario: Scoped token ingest
- **WHEN** a caller sends a valid bearer token with scope `cases:ingest` and a batch of 3 items
- **THEN** CaseLoop accepts the batch and returns `{ ingested, deduplicated, cluster_ids }`

#### Scenario: HMAC ingest
- **WHEN** a caller sends `x-searchlab-signature: sha256=<hex>` over the raw body with a valid sister-link secret
- **THEN** CaseLoop verifies the signature, resolves the tenant, and processes the batch

#### Scenario: Oversized batch rejected
- **WHEN** a batch contains 201 items
- **THEN** CaseLoop returns `413 batch_too_large` and writes no Case

### Requirement: Ingest validation and response
CaseLoop SHALL validate all ingest items before processing and MUST return `422 invalid_params` with field-level issues when any item is invalid.

#### Scenario: Unknown source rejected
- **WHEN** an item uses `source: "patrol"`
- **THEN** CaseLoop rejects the request with `422 invalid_params`

#### Scenario: Supported source accepted
- **WHEN** an item uses one of `manual`, `queryjudge`, `online_signal`, `feedback`, `csv_import`
- **THEN** CaseLoop accepts it and stores that value in `cases.source`

#### Scenario: Empty batch rejected
- **WHEN** `items` is an empty array
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: L1 deterministic deduplication
CaseLoop SHALL merge an incoming observation into the existing open Case with the same `tenant_id` and `query_hash`, and MUST NOT merge into a `closed` Case.

#### Scenario: Same query merges
- **WHEN** an open Case exists for `query_hash = h` and a new observation for `h` arrives
- **THEN** CaseLoop reuses that Case, adds `affected_pv` once, and increments `occurrence_count` once

#### Scenario: Closed case does not merge
- **WHEN** the only Case for `query_hash = h` is `closed`
- **THEN** CaseLoop creates a new Case instead of modifying the closed one

#### Scenario: Same batch does not double count
- **WHEN** one batch contains two observations for the same `query_hash` with `affected_pv` 100 and 300
- **THEN** CaseLoop adds 300 once and increments `occurrence_count` once

#### Scenario: Tags and reasons merge
- **WHEN** an existing Case has `symptom_tags: ["category_mismatch"]` and the incoming item has `["brand_model_mismatch"]`
- **THEN** the stored tags contain both values without duplicates

### Requirement: Ingest batch idempotency
CaseLoop SHALL use `webhook_deliveries` to make ingest items idempotent when a `batch_id` is supplied.

#### Scenario: Replayed batch is idempotent
- **WHEN** the same `batch_id` and the same item are submitted twice
- **THEN** the second request returns `200` with `duplicate: true` and does not add PV again

#### Scenario: Same delivery different payload
- **WHEN** a `batch_id` and `query_hash` pair is reused with a different `payload_hash`
- **THEN** CaseLoop returns `409 payload_mismatch`

#### Scenario: Partial retry continues
- **WHEN** a batch partially succeeded and the caller retries with the same `batch_id`
- **THEN** already processed items are skipped and remaining items are processed without duplicate PV

### Requirement: CSV and JSONL import
CaseLoop SHALL expose `POST /v1/cases/import` for CSV and JSONL content with optional `dry_run`.

#### Scenario: Dry run reports without writes
- **WHEN** an operator submits a CSV with `dry_run: true`
- **THEN** CaseLoop returns row counts, validation issues, and preview statistics without creating or updating any Case

#### Scenario: JSONL commit
- **WHEN** an operator submits valid JSONL with `dry_run: false`
- **THEN** CaseLoop creates or merges Cases with `source = "csv_import"` and returns created, deduplicated, and invalid counts

#### Scenario: Invalid rows can be skipped explicitly
- **WHEN** a file contains invalid rows and the caller sets `skip_invalid: true`
- **THEN** valid rows are committed and invalid rows are returned with their line numbers

#### Scenario: Import size limit
- **WHEN** the uploaded content exceeds 5 MiB or 5000 data rows
- **THEN** CaseLoop returns `413 batch_too_large`

### Requirement: QueryJudge low-score synchronization
CaseLoop SHALL expose `POST /v1/integrations/queryjudge/sync` to pull `GET /v1/rounds/:round_id/low-score-queries` for a configured QueryJudge link.

#### Scenario: Pull maps low-score fields
- **WHEN** QueryJudge returns a query with `query`, `query_hash`, `avg_score`, `zero_result`, `error_tags`, `symptom_tags`, `reasons`, `daily_pv`, `category`, and `top_k_items`
- **THEN** CaseLoop stores `daily_pv` as `affected_pv`, `symptom_tags` and `reasons` on the Case, and preserves the remaining fields as ingest evidence

#### Scenario: Pagination completes
- **WHEN** QueryJudge returns a `cursor` and more than one page
- **THEN** CaseLoop follows the cursor until exhausted and ingests every page once

#### Scenario: QueryJudge link missing
- **WHEN** no enabled QueryJudge link exists for the tenant
- **THEN** CaseLoop returns `409 integration_not_configured` and leaves local data unchanged

#### Scenario: QueryJudge unavailable
- **WHEN** QueryJudge is unreachable during a sync
- **THEN** CaseLoop returns `503 ingest_unavailable` and does not create partial duplicate Cases

### Requirement: QueryJudge round.completed webhook
CaseLoop SHALL expose `POST /v1/webhooks/queryjudge` and consume `round.completed` by pulling low-score details asynchronously.

#### Scenario: Valid notification accepted
- **WHEN** QueryJudge posts `round.completed` with a valid `x-qj-signature` and `x-qj-delivery-id`
- **THEN** CaseLoop verifies the signature, records the delivery, and returns `202 { accepted: true }`

#### Scenario: Low-score threshold from payload
- **WHEN** the payload contains `low_score_max_score: 1.5`
- **THEN** the pull uses `max_score=1.5` instead of the link default

#### Scenario: Duplicate notification
- **WHEN** the same `x-qj-delivery-id` is delivered twice
- **THEN** CaseLoop returns `200 { duplicate: true }` and does not pull or ingest twice

#### Scenario: No QueryJudge link
- **WHEN** no enabled QueryJudge link matches the payload `project_id`
- **THEN** CaseLoop returns `401 invalid_signature` or `409 integration_not_configured` and keeps standalone features usable

### Requirement: Ingest standalone degradation
CaseLoop SHALL remain fully usable for manual reporting, CSV/JSONL import, and scoped-token ingest when QueryJudge, RulePilot, TrafficLab, LLM, Embedding, or a search connector is absent.

#### Scenario: No QueryJudge configured
- **WHEN** an operator imports a CSV and no QueryJudge link exists
- **THEN** the import succeeds and creates or merges Cases normally

#### Scenario: No search connector configured
- **WHEN** an ingested item has no `snapshot_items` and the tenant has no search connector
- **THEN** CaseLoop records an `enrichment_skipped:no_connector` evidence event and still creates the Case

#### Scenario: Ingest queue missing
- **WHEN** `CASE_INGEST` is not bound and the QueryJudge webhook is received
- **THEN** CaseLoop performs a bounded synchronous pull or returns `503` without corrupting local state

### Requirement: Trace context propagation
CaseLoop SHALL accept `x-searchlab-trace-id` on ingest, import, and webhook requests and preserve it for audit and evidence.

#### Scenario: Header trace recorded
- **WHEN** an ingest request carries `x-searchlab-trace-id`
- **THEN** the created or merged Case evidence and audit include that trace id

#### Scenario: Body metadata fallback
- **WHEN** the header is absent and the item metadata contains `trace_id`
- **THEN** CaseLoop uses the metadata value for the evidence trace

#### Scenario: Header wins on conflict
- **WHEN** the header and metadata contain different trace ids
- **THEN** CaseLoop records the header value as authoritative and preserves the metadata value separately

#### Scenario: Trace does not affect idempotency
- **WHEN** the same batch is retried with a different trace id
- **THEN** idempotency is still determined by `batch_id` and `query_hash`, not by `trace_id`

### Requirement: Ingest input limits
CaseLoop SHALL enforce deterministic size caps and MUST reject oversized fields with `422 invalid_params`.

#### Scenario: Query too long
- **WHEN** an item query exceeds 500 characters
- **THEN** CaseLoop rejects the batch with `422 invalid_params`

#### Scenario: Too many tags
- **WHEN** an item supplies more than 50 `symptom_tags`
- **THEN** CaseLoop rejects the batch with `422 invalid_params`

#### Scenario: Snapshot items too large
- **WHEN** an item supplies more than 100 `snapshot_items`
- **THEN** CaseLoop rejects the batch with `422 invalid_params`
