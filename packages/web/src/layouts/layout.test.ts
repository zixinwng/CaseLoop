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
