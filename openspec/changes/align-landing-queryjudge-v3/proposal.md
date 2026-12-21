# Proposal

## Why

The current CaseLoop landing page presents a compact feature list but does not explain the product's governance story with the clarity and interaction patterns established by QueryJudge's current V3 landing page. Aligning the reusable visual system and narrative will give visitors a consistent SearchLab entry experience while keeping CaseLoop's own terminology, brand color, and demo behavior.

## What Changes

- Rebuild the landing page around the QueryJudge V3 structure: navigation, two-column hero, product facts, problem/solution pairs, interactive three-step flow, attribution result showcase, trust and human/AI responsibilities, comparison, deployment, FAQ, final CTA, and footer.
- Reuse QueryJudge V3 button layouts, spacing, typography, bordered panels, responsive behavior, keyboard states, and reduced-motion behavior without copying evaluation-specific visuals or claims.
- Replace the hero subtitle with product-led copy about multiple sources and one-click AI attribution reports; remove concrete sister-product names from that subtitle.
- Describe demo resets only as daily, without a concrete reset time or timezone.
- Keep all visitor-facing landing copy in the CaseLoop Chinese locale and preserve existing demo/admin/member, login, setup, and console CTA routing.
- Add focused content, interaction, accessibility, terminology, and style-contract coverage for the new page.

## Capabilities

### New Capabilities

- `landing-experience`: Public landing-page narrative, reusable presentation behavior, instance-aware calls to action, accessible sample interactions, and demo reset messaging.

### Modified Capabilities

None.

## Impact

- `packages/web/src/pages/LandingPage.vue` and new landing-only Vue components.
- `packages/web/src/locales/zh-CN.ts` and landing/i18n/terminology tests.
- No backend, route, schema, API, shared `ui-kit`, token, or QueryJudge source changes.
- Existing authentication and demo behavior remains unchanged; sample data is explicitly labeled and does not represent customer results.
