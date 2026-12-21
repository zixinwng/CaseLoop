import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { i18n } from "../i18n";

const source = readFileSync(resolve(process.cwd(), "src/pages/LandingPage.vue"), "utf8");

describe("QueryJudge V3 landing composition", () => {
  it("keeps all eight narrative sections and anchors in order", () => {
    const anchors = [
      "problem",
      "how",
      "results",
      "trust",
      "responsibilities",
      "compare",
      "dev",
      "faq",
    ];
    const positions = anchors.map((anchor) => source.indexOf(`id="${anchor}"`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));

    for (const section of anchors) {
      expect(i18n.global.te(`page.landing.${section}.index`)).toBe(true);
    }
    expect(source).toContain("<HeroClusterProof");
    expect(source).toContain("<GovernanceFlow");
    expect(source).toContain("<AttributionResult");
    expect(source).toContain("<ResponsibilityCards");
  });

  it("preserves demo roles, self-hosted states, and the secondary hero action", () => {
    expect(source).toContain("resolveLandingCta");
    expect(source).toContain('await enterAs("admin")');
    expect(source).toContain("enterAs('member')");
    expect(source).toContain('v-else class="cl-link" href="#how"');
    expect(source).toContain('router.push("/dashboard")');
    expect(source).toContain('router.push("/setup")');
    expect(source).toContain('router.push("/login")');
    expect(source).toContain(":loading=\"entering\"");
  });

  it("copies the real quick-start command and announces the result", () => {
    expect(source).toContain("async function copyCode()");
    expect(source).toContain('navigator.clipboard.writeText(t("page.landing.dev.code"))');
    expect(source).toContain('copyState.value = "copied"');
    expect(source).toContain('copyState.value = "error"');
    expect(source).toContain('aria-live="polite"');
  });

  it("uses V3 landing geometry, responsive rules, and reduced motion", () => {
    expect(source).toMatch(/\.cl-btn\s*\{[^}]*height:\s*40px/su);
    expect(source).toContain("max-width: 1120px");
    expect(source).toContain("@media (max-width: 1279px)");
    expect(source).toContain("@media (max-width: 959px)");
    expect(source).toContain("@media (max-width: 639px)");
    expect(source).toContain("@media (prefers-reduced-motion: reduce)");
    expect(source).toContain("scroll-behavior: auto");
  });

  it("does not expose a concrete demo reset time", () => {
    expect(source).not.toMatch(/\b\d{1,2}:\d{2}\b|UTC/iu);
    expect(source).toContain("page.landing.finalCta.reset");
  });
});
