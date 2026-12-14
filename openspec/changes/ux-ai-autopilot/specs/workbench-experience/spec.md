# Spec Delta

## Purpose

Defines the QueryJudge-aligned CaseLoop workbench: design tokens, application shell, shared components, AI-first information architecture, case-level AI review panels, the landing page, and the canonical Chinese terminology guard.

## ADDED Requirements

### Requirement: QueryJudge-aligned tokens and application shell

CaseLoop SHALL align its web tokens and shell with QueryJudge using 4/6/8 px radii, teal accents `#0E7490` and `#22D3EE`, canvases `#F7F8FA` and `#0B0D11`, a 56 px header, a 220 px grouped sidebar, and a mobile drawer.

#### Scenario: Tokens match the target values
- **WHEN** `tokens.css` is loaded in light or dark mode
- **THEN** the canvas, surface, text, accent, and radius tokens match the documented values and legacy aliases map to them

#### Scenario: Text and accent meet WCAG AA
- **WHEN** the token contrast test computes key foreground and background pairs
- **THEN** body text is at least `4.5:1` and accent or large-text pairs are at least `3:1` in both themes

#### Scenario: Desktop header shows required controls
- **WHEN** an authenticated user opens a desktop viewport
- **THEN** the 56 px header shows `BrandLockup`, the primary report action, theme toggle, token entry, and the user menu

#### Scenario: Sidebar groups and active line
- **WHEN** a desktop user navigates the sidebar
- **THEN** it is 220 px wide, groups items under 运行, 资产, AI, and 设置, and marks the active item with a 2 px inset accent line

#### Scenario: Mobile drawer behaves accessibly
- **WHEN** the viewport is below 960 px and the menu button is used
- **THEN** a drawer opens with focus containment, closes on Escape, overlay click, or route change, and uses the 48 px phone header

#### Scenario: Theme choice persists
- **WHEN** the user toggles light or dark mode
- **THEN** the choice persists in `cl-theme` and survives reload

### Requirement: Shared workbench components and state contract

CaseLoop SHALL provide shared `PageHeader`, `FilterBar`, `DataTable`, `AppButton` including `danger-ghost`, `EmptyState`, `ErrorState`, and `AppSkeleton`, with mutually exclusive loading and empty states and card layout on phones.

#### Scenario: Loading hides the empty state
- **WHEN** a `DataTable` is loading
- **THEN** it renders skeletons and does not render `EmptyState`

#### Scenario: Empty state hides skeletons
- **WHEN** loading finished with zero rows
- **THEN** it renders `EmptyState` and no skeleton rows

#### Scenario: Errors replace stale rows
- **WHEN** a request fails
- **THEN** it renders `ErrorState` with a retry action and does not keep stale rows visible

#### Scenario: Phone layout renders cards
- **WHEN** the viewport is below 640 px
- **THEN** table rows render as labeled cards while row click and selection still work

#### Scenario: Danger-ghost is a distinct button variant
- **WHEN** `AppButton` uses `danger-ghost`
- **THEN** it renders transparent background with danger-colored text, a danger-soft hover, and a visible focus ring

#### Scenario: Viewers see no mutation controls
- **WHEN** the signed-in role is `viewer`
- **THEN** shared pages hide create, edit, merge, push, and run controls while keeping data readable

### Requirement: AI-first dashboard and cluster workbench

CaseLoop SHALL make AI problem clusters the primary workbench through grouped navigation, dashboard attention queues, cluster tabs for pending attribution, merge suggestions and all clusters, and a detail page with recommendation, suggestion, push, and review actions.

#### Scenario: Navigation prioritizes AI clusters
- **WHEN** an authenticated user views the sidebar
- **THEN** 运行 lists 总览, AI 问题簇 with a pending count badge, and 明细问题 in that order

#### Scenario: Dashboard leads with attention queues
- **WHEN** `/dashboard` loads
- **THEN** the attention strip and pending-attribution list appear before metric distributions and recent cases

#### Scenario: Cluster list defaults to pending attribution
- **WHEN** a user opens `/clusters`
- **THEN** the 待确认归因 tab is selected and the table includes recommendation and merge-suggestion columns

#### Scenario: Merge suggestion requires confirmation
- **WHEN** a user accepts an AI merge suggestion
- **THEN** the UI names the target and source clusters and calls the merge API only after confirmation

#### Scenario: Cluster detail exposes AI and handoff state
- **WHEN** a cluster has a recommendation and a handoff record
- **THEN** the page shows the recommendation, suggestion chips, confidence, evidence, review actions, and the latest handoff status or workbench entry

#### Scenario: Push is disabled without a RulePilot link
- **WHEN** no RulePilot link is configured
- **THEN** the push button is disabled with an explanation and a link to external integrations

### Requirement: Case detail AI attribution and snapshot comparison

CaseLoop SHALL add AI attribution controls, attribution history comparison, and snapshot comparison to `/cases/:id` by consuming the existing attribution and snapshot actions without adding new server endpoints.

#### Scenario: Run attribution from a triaged case
- **WHEN** a case is in `triaged` and an operator runs AI attribution
- **THEN** the page calls `attribution.run`, shows a busy state, and explains the manual path when `enqueued` is false

#### Scenario: Run is disabled elsewhere
- **WHEN** the case status is not `triaged`
- **THEN** the run control is disabled and explains why

#### Scenario: Pending proposal can be confirmed or rejected
- **WHEN** a pending attribution exists
- **THEN** the page offers confirm and reject actions and reflects the resulting status and timeline

#### Scenario: Attribution history compares changes
- **WHEN** at least two attributions exist
- **THEN** the page compares the latest and previous category, confidence, hypothesis, and evidence references and highlights changed fields

#### Scenario: First attribution has a first-run state
- **WHEN** only one attribution exists
- **THEN** the comparison panel states that there is no previous attribution instead of showing an empty diff

#### Scenario: Snapshots compare result changes
- **WHEN** at least two snapshots exist for the case
- **THEN** the page shows added, removed, and rank-changed items from the latest snapshot diff, and shows first-snapshot or no-connector states otherwise

### Requirement: Landing page and canonical terminology guard

CaseLoop SHALL align `/` with the QueryJudge interaction style and SHALL enforce a canonical Chinese glossary across locale messages and Vue templates through an automated `terminology.test.ts` guard.

#### Scenario: Landing reflects the AI cluster story
- **WHEN** a visitor opens `/` on a demo instance
- **THEN** the page shows `BrandLockup`, theme toggle, the demo CTA, and an AI cluster review preview in the QueryJudge visual language

#### Scenario: Banned display copy fails the guard
- **WHEN** locale values or `.vue` template text contain 姊妹系统, 姊妹项目, bad case, 案件, 台账, variant_key, query_hash, all_decisions, L1, L2, L3, Embedding, triaged, or reopened
- **THEN** `terminology.test.ts` fails with the file, term, and context

#### Scenario: Brand names and code identifiers are allowed
- **WHEN** the guard scans `CaseLoop`, `QueryJudge`, `RulePilot`, or `TrafficLab` and code inside script or style blocks
- **THEN** it does not report a violation

#### Scenario: Canonical terms are present
- **WHEN** the guard runs against the cleaned locale
- **THEN** canonical labels for 问题, 问题簇, 查询指纹, 实验分组, 待归因, 复发, 自动聚合, and 向量聚类 exist

#### Scenario: Landing CTA behavior is preserved
- **WHEN** instance state changes among demo, logged-in, needs-setup, and anonymous
- **THEN** `resolveLandingCta` still returns the demo, console, setup, or login target
