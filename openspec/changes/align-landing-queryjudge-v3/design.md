# Design

## Context

See `proposal.md` — Why. QueryJudge routes `/` to `NewLandingV3Page.vue`; its older `LandingPage.vue` is only a backup and is not a reference. CaseLoop already shares the QueryJudge token family and has its own cyan accent overrides, locale guards, `AppButton`, `BrandLockup`, `ThemeToggle`, and `resolveLandingCta` state resolver.

## Goals / Non-Goals

**Goals:**

- Port the reusable V3 composition and visual measurements into the existing CaseLoop landing route.
- Keep domain-specific sample visuals and all display copy in CaseLoop control.
- Preserve current authentication/demo behavior and existing working-tree changes outside this scope.

**Non-Goals:**

- No shared component extraction across repositories, backend changes, new routes, token changes, or edits to generated `ui-kit` files.
- No QJ evaluation metrics, grading modes, unsupported quantitative AI/human ratios, or unverified customer claims.

## Decisions

### Use the current V3 page as the visual source
Mirror its 1120px content column, 56px navigation, 40px landing buttons, 6px geometry, 72px sections, hairline grids, sticky split headings, band sections, comparison table/cards, inverse final CTA, responsive rules, and reduced-motion handling. Rename classes to CaseLoop landing semantics rather than carrying over the `nl3` experiment prefix.

Alternative considered: restyle the existing short sections incrementally. Rejected because it would preserve the weaker narrative and produce a visual approximation rather than the requested reusable V3 structure.

### Split only the substantial sample visuals
Keep page composition and CTA state in `pages/LandingPage.vue`. Add landing-only components corresponding to the hero cluster proof, interactive governance flow, attribution result showcase, and human/AI responsibility cards. Reuse inline V3 arrow/icon geometry where practical instead of introducing an icon dependency.

Alternative considered: one monolithic Vue file. Rejected because the interactive flow and result panels would make the page difficult to test and review.

### Keep every visible string in `zh-CN.ts`
Use i18n keys in both the page and new components, including sample rows, status messages, ARIA labels, and code labels. Unlike QJ's standalone V3 copy candidate, CaseLoop already enforces locale and canonical terminology, so a separate hardcoded content module would bypass those guards.

### Preserve the existing CTA resolver and authentication calls
Retain `resolveLandingCta`, `demoStore.load`, `auth.fetchMe`, `auth.needsSetup`, and administrator/member demo login routing to `/dashboard`. Use the V3 loading and secondary-action presentation without changing role semantics.

### Treat all showcased data as examples
Use the existing representative cluster story and README-supported capabilities. Label every sample panel and the product-facts strip. Do not show performance percentages as actual measured customer outcomes; confidence and PV values remain explicitly sample data.

### Scope type verification to the changed Landing surface
The repository has no Web `typecheck` script or installed `vue-tsc`. Run an on-demand Vue TypeScript check against the Landing page, its new components, and the CTA resolver without adding project dependencies. A whole-repository check was also attempted and reported pre-existing errors in unrelated layout, admin, case, cluster, and dashboard files; the user confirmed those errors remain outside this change.

## Risks / Trade-offs

- [A near-literal V3 port introduces more markup and CSS than the current page] → Split interactive/sample visuals, add focused tests, and avoid unrelated abstraction.
- [The working tree already contains landing and locale changes] → Treat current file contents as the baseline and make only the confirmed replacement; do not revert other modified files.
- [Rich sample panels may imply real data or actions] → Label samples, keep interactions local, and make the only real mutations the existing demo login and clipboard action.
- [New long Chinese copy may overflow on mobile] → Reuse V3 breakpoints, allow normal wrapping, switch comparison tables to cards, and verify narrow viewports.
