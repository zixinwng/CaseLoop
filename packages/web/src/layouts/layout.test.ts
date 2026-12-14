import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "src/layouts/AppLayout.vue"),
  "utf8",
);

describe("application shell contract", () => {
  it("uses the QueryJudge shell: BrandLockup, 56px header, grouped 220px sidebar", () => {
    expect(source).toContain("BrandLockup");
    expect(source).toContain("layout.groups.run");
    expect(source).toContain("layout.groups.assets");
    expect(source).toContain("layout.groups.ai");
    expect(source).toContain("layout.groups.settings");
    expect(source).toContain("var(--shell-header)");
    expect(source).toContain("var(--shell-aside)");
    expect(source).toContain("inset 2px 0 0 var(--accent)");
  });

  it("exposes a focus-contained mobile drawer and the pending badge", () => {
    expect(source).toContain("app-drawer-overlay");
    expect(source).toContain("aria-expanded");
    expect(source).toContain('event.key === "Escape"');
    expect(source).toContain("pendingAttribution");
    expect(source).toContain("app-nav__badge");
  });

  it("hides write entry points from viewers", () => {
    expect(source).toContain("const canWrite = computed");
    expect(source).toContain('auth.role === "tenant_admin" || auth.role === "member"');
    expect(source).toContain('v-if="canWrite"');
  });
});

describe("demo banner contract", () => {
  it("renders the RulePilot banner structure with a labelled action", () => {
    expect(source).toContain('class="demo-banner__title"');
    expect(source).toContain('{{ t("layout.demo.title") }}');
    expect(source).toContain('{{ t("layout.demo.banner") }}');
    expect(source).toContain('class="demo-banner__action"');
    expect(source).toContain('<RouterLink class="demo-banner__action" to="/">');
    expect(source).toContain('{{ t("layout.demo.back") }}');
  });

  it("uses the accent card styling instead of a warning strip", () => {
    expect(source).toContain("margin: var(--space-4) var(--page-pad) 0;");
    expect(source).toContain("padding: 10px 16px;");
    expect(source).toContain("border: 1px solid var(--accent);");
    expect(source).toContain("border-radius: var(--radius-md);");
    expect(source).toContain("background: var(--accent-soft);");
    expect(source).toContain("font-size: 13px;");
    expect(source).toContain("flex-wrap: wrap;");
    expect(source).not.toContain("var(--warning-soft)");
  });

  it("styles the action as a button, not an underlined text link", () => {
    expect(source).toContain("margin-left: auto;");
    expect(source).toContain("text-decoration: none;");
    expect(source).not.toContain("text-decoration: underline;");
  });
});
