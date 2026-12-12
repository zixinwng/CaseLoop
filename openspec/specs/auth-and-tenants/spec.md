# Auth and Tenants

## Scope
Multi-tenant authentication, RBAC memberships, API tokens, trust policies, and audit logging across CaseLoop.

## Current Behavior (Code-Verified)
- **Schema** (`packages/core/drizzle/0000_init.sql`, `0002_noisy_sentinels.sql`): `tenants`, `users`, `memberships`, `api_tokens`, `setup_state`, `audit_logs`, `trust_policies`.
- **Auth Routes**: `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/setup`, `/health` (`/api/health`).
- **Actions** (`packages/core/src/actions/`):
  - `token.*`: `createTokenAction`, `listTokensAction`, `revokeTokenAction` (scoped API tokens, verified in `token-scopes.test.ts`).
  - `member.*`: `inviteMemberAction`, `listMembersAction`, `updateMemberAction`, `resetMemberPasswordAction`, `disableMemberAction`.
  - `trust.*`: `listTrustAction`, `setTrustAction`.
- **Runtimes**: Shared Hono app in `packages/core` hosted on Cloudflare Workers + D1 (`packages/worker`) and Node.js + SQLite (`packages/server`).
