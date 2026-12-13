# Spec Delta

## Purpose

Defines CaseLoop's three-stage progressive aggregation from individual Badcases into common problem clusters, including rule and embedding clustering, optional LLM root-cause attribution, manual merge and split, and the cluster context contract consumed by RulePilot.

## ADDED Requirements

### Requirement: Problem cluster record
CaseLoop SHALL persist each common problem in `problem_clusters` with `id`, `tenant_id`, `cluster_key`, `title`, `status`, `signal_bucket`, root-cause fields, aggregates, assignee, linkage fields, and timestamps.

#### Scenario: New cluster created
- **WHEN** an ingested Case matches no active cluster
- **THEN** CaseLoop creates a cluster with `status = "open"`, `case_count = 1`, and `affected_pv` equal to the Case value

#### Scenario: Cluster key is tenant-unique
- **WHEN** two clusters in the same tenant produce the same `cluster_key`
- **THEN** CaseLoop retries with a suffixed key and MUST NOT create a duplicate `(tenant_id, cluster_key)` row

#### Scenario: Aggregates are recomputed
- **WHEN** a Case moves into or out of a cluster
- **THEN** `affected_pv` and `case_count` are recomputed from member Cases rather than adjusted blindly

### Requirement: L2 rule-based clustering fallback
CaseLoop SHALL group Cases without embeddings by `(signal_bucket, category_l1 or primary symptom_tag)` and then by character bigram or token Jaccard similarity at or above `0.65`, or by a shared core stem.

#### Scenario: Similar queries merge without embeddings
- **WHEN** two queries in the same bucket have bigram or token Jaccard of `0.72`
- **THEN** CaseLoop assigns the new Case to the existing active cluster

#### Scenario: Dissimilar queries stay separate
- **WHEN** two queries in the same bucket have similarity `0.40` and share no core stem
- **THEN** CaseLoop creates a new cluster

#### Scenario: Closed clusters are not targets
- **WHEN** the only similar cluster has `status = "closed"`
- **THEN** CaseLoop creates a new cluster instead of adding to the closed one

### Requirement: L2 embedding clustering
CaseLoop SHALL use the tenant's enabled `purpose = "embedding"` provider when available and merge into an active cluster when cosine similarity is at or above `0.82`.

#### Scenario: Embedding similarity merges
- **WHEN** the normalized query vector has cosine `0.90` with a cluster centroid in the same bucket
- **THEN** the Case joins that cluster and the centroid is updated incrementally

#### Scenario: Centroid stores model and dimension
- **WHEN** a centroid is persisted
- **THEN** it contains `model`, `dim`, and a normalized `vector`

#### Scenario: Model or dimension mismatch
- **WHEN** the current embedding model or dimension differs from the stored centroid
- **THEN** CaseLoop does not mix vectors, records a degradation event, and falls back to rule mode for that comparison

### Requirement: Embedding failure degrades to rules
CaseLoop MUST fall back to rule-based clustering when the embedding provider is missing, times out, returns an error, or returns invalid vectors.

#### Scenario: Embedding timeout
- **WHEN** the embedding call times out during ingest
- **THEN** the Case is still created and clustered using rule mode

#### Scenario: No embedding provider
- **WHEN** the tenant has no enabled embedding provider
- **THEN** all clustering uses rule mode without user-visible errors

### Requirement: L3 cluster root-cause attribution
CaseLoop SHALL optionally use an enabled `purpose = "attribution"` provider to produce a strict JSON cluster attribution containing title, one of seven root-cause categories, summary, confidence, evidence references, recommendation, and suggested merge cluster ids.

#### Scenario: Valid attribution updates cluster
- **WHEN** the LLM returns a valid payload with `root_cause_category: "synonym"` and `confidence: 86`
- **THEN** CaseLoop stores the title, category, summary, and confidence on the cluster

#### Scenario: Invalid attribution is rejected
- **WHEN** the LLM returns a category outside `tokenization`, `synonym`, `recall`, `ranking`, `data`, `frontend`, `other`
- **THEN** CaseLoop writes no partial attribution and records `cluster.attribution_failed`

#### Scenario: Suggested merge is advisory
- **WHEN** the LLM returns `suggested_merge_cluster_ids`
- **THEN** CaseLoop stores or returns the suggestion but MUST NOT merge the clusters automatically

#### Scenario: New cases reach the attribution threshold
- **WHEN** a cluster gains enough new Cases to reach the configured threshold
- **THEN** CaseLoop enqueues or runs a cluster attribution pass

### Requirement: Manual cluster attribution fallback
CaseLoop SHALL allow a human to edit title, root-cause category, summary, confidence, and status when LLM attribution is unavailable or rejected.

#### Scenario: No LLM provider
- **WHEN** no attribution provider exists
- **THEN** the cluster remains available with `status = "open"` and manual editing is allowed

#### Scenario: Human confirms attribution
- **WHEN** an authorized user sets a root cause and moves the cluster to `attributed`
- **THEN** CaseLoop records the change in `audit_logs` and exposes the new state

### Requirement: Cluster attribution decision
CaseLoop SHALL let a human confirm, reject, or rerun a cluster attribution without losing the audit trail.

#### Scenario: Confirm attribution
- **WHEN** a user confirms the proposed root cause
- **THEN** CaseLoop persists the root-cause fields, moves the cluster to `attributed`, and audits the decision

#### Scenario: Reject attribution
- **WHEN** a user rejects the proposed root cause
- **THEN** CaseLoop clears the root-cause fields, returns the cluster to `open`, and audits the previous values

#### Scenario: Rerun attribution
- **WHEN** a user reruns attribution for a cluster
- **THEN** CaseLoop recomputes L2/L3 and replaces the attribution only if the new result is valid

### Requirement: Cluster list API
CaseLoop SHALL expose `GET /v1/clusters` with default `affected_pv DESC` ordering, status, root-cause, signal-bucket, source, assignee, and text filters.

#### Scenario: RulePilot pulls open clusters
- **WHEN** RulePilot calls `GET /v1/clusters?status=open,attributed&sort=affected_pv_desc&limit=20`
- **THEN** CaseLoop returns at most 20 matching clusters ordered by `affected_pv` descending

#### Scenario: Representative queries included
- **WHEN** a cluster is returned in the list
- **THEN** `representative_queries` contains the top five member Cases with `case_id`, `query`, `query_hash`, `affected_pv`, and `symptom_tags`

#### Scenario: Unsupported sort rejected
- **WHEN** a caller requests a sort other than `affected_pv_desc`
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Cluster detail API
CaseLoop SHALL expose `GET /v1/clusters/:cluster_id` with the cluster fields, representative queries, linkage fields, confidence, events, and allowed transitions.

#### Scenario: Detail returns contract fields
- **WHEN** RulePilot requests an existing cluster
- **THEN** the response includes `cluster_id`, `title`, `status`, `signal_bucket`, `root_cause_category`, `root_cause_summary`, `affected_pv`, `case_count`, `representative_queries`, `linked_ruleset_version`, and `linked_experiment_id`

#### Scenario: Cross-tenant cluster is hidden
- **WHEN** a caller requests a cluster owned by another tenant
- **THEN** CaseLoop returns `404 not_found`

#### Scenario: Full case list uses case filter
- **WHEN** the UI needs all Cases in a cluster
- **THEN** it calls `case.list` with the `clusterId` filter instead of overloading the cluster detail payload

### Requirement: Cluster update and assignment
CaseLoop SHALL expose `PATCH /v1/clusters/:cluster_id` to update title, assignee, linkage fields, root-cause fields, confidence, and status.

#### Scenario: Assign owner
- **WHEN** an authorized user sets `assignee_id` to an active member of the tenant
- **THEN** CaseLoop persists the assignee and writes an audit entry

#### Scenario: Invalid assignee
- **WHEN** `assignee_id` refers to a user outside the tenant or to a disabled user
- **THEN** CaseLoop returns `422 invalid_assignee`

#### Scenario: Link a ruleset version
- **WHEN** a user sets `linked_ruleset_version` to `rp-main-v13`
- **THEN** CaseLoop persists the value and exposes it in later cluster reads

### Requirement: Cluster lifecycle transitions
CaseLoop SHALL allow only `open → attributed | closed`, `attributed → fixing | open | closed`, `fixing → verified | attributed | closed`, `verified → closed | fixing`, and `closed → attributed`.

#### Scenario: Valid transition
- **WHEN** an `attributed` cluster is moved to `fixing`
- **THEN** CaseLoop accepts the transition and records an audit event

#### Scenario: Invalid transition
- **WHEN** an `open` cluster is moved directly to `verified`
- **THEN** CaseLoop returns `409 invalid_transition`

#### Scenario: Allowed transitions exposed
- **WHEN** a cluster detail is read
- **THEN** it includes `allowed_transitions` derived from the server-side lifecycle

### Requirement: Cluster merge
CaseLoop SHALL expose `POST /v1/clusters/merge` to merge two or more clusters into one target cluster.

#### Scenario: Merge moves cases and recomputes
- **WHEN** a user merges three clusters and selects a target
- **THEN** all member Cases move to the target, both target and source aggregates are recomputed, and an audit event is written

#### Scenario: Source clusters are closed
- **WHEN** a merge completes
- **THEN** source clusters remain readable with `status = "closed"` and do not physically disappear

#### Scenario: Merge requires multiple clusters
- **WHEN** `cluster_ids` contains fewer than two ids
- **THEN** CaseLoop returns `422 invalid_params`

### Requirement: Cluster split
CaseLoop SHALL expose `POST /v1/clusters/:cluster_id/split` to move selected Cases into a new cluster or an existing target cluster.

#### Scenario: Split creates a new cluster
- **WHEN** a user splits two Cases out of a cluster without a target
- **THEN** CaseLoop creates a new `open` cluster, moves the Cases, and recomputes both clusters

#### Scenario: Split into existing cluster
- **WHEN** a user splits Cases into `target_cluster_id`
- **THEN** the Cases move to that cluster and both source and target aggregates are recomputed

#### Scenario: Invalid case membership
- **WHEN** a requested `case_ids` entry is not a member of the source cluster or is cross-tenant
- **THEN** CaseLoop returns `422 invalid_params` and moves nothing

### Requirement: Cluster recluster
CaseLoop SHALL expose `POST /v1/clusters/:cluster_id/recluster` to recompute centroid and re-run L2/L3 for the cluster's member Cases.

#### Scenario: Recluster moves outliers
- **WHEN** a member Case no longer matches the cluster under the current configuration
- **THEN** CaseLoop moves it to the closest active cluster or a new cluster and returns the moved count

#### Scenario: Recluster without LLM
- **WHEN** `recluster` runs and no attribution provider exists
- **THEN** it still recomputes rule/embedding assignments and leaves attribution for manual editing

#### Scenario: Recluster is bounded
- **WHEN** a cluster has more than 500 member Cases
- **THEN** CaseLoop processes the first 500 by `affected_pv DESC` and reports truncation

### Requirement: Cluster aggregation is tenant-isolated
CaseLoop MUST scope every cluster read and write to the actor's `tenant_id`.

#### Scenario: Foreign case cannot be assigned
- **WHEN** a user tries to set `cluster_id` to a cluster from another tenant
- **THEN** CaseLoop returns `422 invalid_params` and does not modify the Case
