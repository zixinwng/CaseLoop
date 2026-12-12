# Cases and Snapshots

## Scope
Badcase lifecycle management, search result snapshots, search connectors, and variant-level reporting.

## Current Behavior (Code-Verified)
- **Schema** (`packages/core/drizzle/0001_elite_trish_tilby.sql`): `cases`, `case_events`, `snapshots`, `search_connectors`.
- **Actions** (`packages/core/src/actions/`):
  - `case.*`: `createCaseAction`, `listCasesAction`, `getCaseAction`, `transitionCaseAction` (plus `enqueueAttribution` on creation).
  - `case-reporting`: `caseSummaryAction`, `caseExportAction`, `caseStatsByVariantAction` (supports case variant tags).
  - `snapshot.*`: `captureSnapshotAction`, `listSnapshotsAction`, `getSnapshotAction`.
  - `connector.*`: `createConnectorAction`, `listConnectorsAction`, `updateConnectorAction`, `deleteConnectorAction`, `testConnectorAction` (encrypted credentials via `security/credentials.ts`).
