# Regression and Integrations

## Scope
Rule/LLM regression runs, QueryJudge integration, and external client surfaces (Web UI, CLI, MCP, API Client).

## Current Behavior (Code-Verified)
- **Schema** (`packages/core/drizzle/0005_tense_warhawk.sql`): `regression_runs`, `qj_integrations`.
- **Actions** (`packages/core/src/actions/`):
  - `regression.*`: `runRegressionAction`, `listRegressionRunsAction` (rule replay & LLM diff).
  - `qjIntegration.*`: `setQjIntegrationAction`, `getQjIntegrationAction`, `deleteQjIntegrationAction`.
- **Clients**:
  - `packages/api-client`: Typed HTTP client for `/actions/:name` and `/actions/meta`.
  - `packages/cli` (`cl` binary): CLI wrapper over `@caseloop/api-client`.
  - `packages/mcp` (`caseloop-mcp` binary): MCP stdio server exposing CaseLoop actions.
  - `packages/web`: Vue 3 + Pinia + Vue Router + Vue I18n SPA.
