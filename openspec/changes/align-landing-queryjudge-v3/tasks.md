# Tasks

## 1. Localized narrative and copy

- [x] 1.1 Add landing content tests for the confirmed hero subtitle, eight-section copy model, sample-data labels, and time-free daily reset messaging; run the focused tests and verify they fail against the current locale.
- [x] 1.2 Replace the landing locale content with the confirmed CaseLoop narrative, including all sample, interaction, ARIA, deployment, FAQ, and footer strings; rerun the focused content, locale, and terminology tests until green.

## 2. Landing sample interactions

- [x] 2.1 Add component tests for the three-step flow tabs, hero/result sample labeling, human/AI responsibility content, and keyboard-reachable controls; run them and verify the expected missing-component failures.
- [x] 2.2 Implement the hero cluster proof, governance flow console, attribution result showcase, and responsibility cards using CaseLoop tokens and locale keys; rerun the component and terminology tests until green.

## 3. QueryJudge V3 page composition

- [x] 3.1 Add landing page contract tests for V3 section order and anchors, primary/secondary CTA states, clipboard feedback, responsive/reduced-motion rules, and prohibited concrete reset times; run them and verify they fail against the current page.
- [x] 3.2 Rebuild `LandingPage.vue` with the confirmed V3 navigation, hero, facts, eight sections, comparison, code copy, final CTA, and footer while preserving existing authentication/demo routing; rerun the landing page and CTA tests until green.

## 4. Integration verification

- [x] 4.1 Verify the Landing change with `pnpm --filter web test` (23 files / 113 tests), Landing-scoped `vue-tsc`, and `pnpm build:web`; inspect light/dark themes, flow tabs, FAQ, clipboard states, and the 846px viewport; record the successful output and document the unrelated pre-existing whole-repository type errors without expanding scope.

## Workflow follow-up

- Sync and archive the change only after implementation review and acceptance.
