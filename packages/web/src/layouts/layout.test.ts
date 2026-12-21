import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "src/layouts/AppLayout.vue"),
  "utf8",
);
const sharedShell = readFileSync(
  resolve(process.cwd(), "src/ui-kit/AppShell.vue"),
  "utf8",
);
const sharedChip = readFileSync(
  resolve(process.cwd(), "src/ui-kit/DemoStatusChip.vue"),
  "utf8",
);

describe("shared shell integration", () => {
  it("delegates layout structure to the shared AppShell", () => {
    expect(source).toContain('from "../ui-kit"');
    expect(source).toContain("<AppShell");
    expect(source).toContain(':nav-sections="navSections"');
    expect(source).toContain(':active-path="route.path"');
    expect(source).toContain('@navigate="(to) => router.push(to)"');
  });

  it("keeps the grouped navigation and maps the pending badge onto /clusters", () => {
    expect(source).toContain("layout.groups.run");
    expect(source).toContain("layout.groups.assets");
    expect(source).toContain("layout.groups.ai");
    expect(source).toContain("layout.groups.settings");
    expect(source).toContain("pendingAttribution");
    expect(source).toContain('item.to === "/clusters"');
    expect(source).toContain("badge");
  });

  it("fills brand, header actions and the sidebar account footer", () => {
    expect(source).toContain('<template #brand>');
    expect(source).toContain("<RouterLink");
    expect(source).toContain('to="/dashboard"');
    expect(source).toContain("BrandLockup");
    expect(source).toContain('<template #header-actions>');
    expect(source).toContain("ThemeToggle");
    expect(source).toContain("layout.tokens");
    expect(source).toContain('<template #sidebar-footer>');
    expect(source).toContain("<AccountMenu");
    expect(source).toContain('<template #drawer-footer>');
    expect(source).toContain("layout.logout");
    expect(source).not.toContain('<template #header-user>');
  });

  it("exposes Shell 2.0 commands, keyboard shortcut and account menu actions", () => {
    expect(source).toContain("<CommandPalette");
    expect(source).toContain("command-palette-trigger");
    expect(source).toContain("event.key.toLowerCase() === \"k\"");
    expect(source).toContain("layout.commandNav");
    expect(source).toContain("layout.commandActions");
    expect(source).toContain("layout.helpFeedback");
    expect(source).toContain("onUserCommand");
  });

  it("hides write entry points from viewers", () => {
    expect(source).toContain("const canWrite = computed");
    expect(source).toContain(
      'auth.role === "tenant_admin" || auth.role === "member"',
    );
    expect(source).toContain('v-if="canWrite"');
  });
});

describe("subtle demo mode indicator", () => {
  it("passes demo copy to the shared shell and removes the old banner", () => {
    expect(source).toContain(':demo-mode="demoStore.demo"');
    expect(source).toContain(":demo-title=\"t('demo.bannerTitle')\"");
    expect(source).toContain(":demo-body=\"t('demo.bannerBody')\"");
    expect(source).toContain(":demo-exit-label=\"t('demo.bannerAction')\"");
    expect(source).toContain('@demo-exit="router.push(\'/\')"');
    expect(source).not.toContain("demo-banner");
  });

  it("renders DemoStatusChip in the header top-right via AppShell", () => {
    expect(sharedShell).toContain("DemoStatusChip");
    expect(sharedShell).toContain('v-if="props.demoMode"');
    expect(sharedChip).toContain('data-test="demo-status-chip"');
    expect(sharedChip).toContain('data-test="demo-status-trigger"');
    expect(sharedChip).toContain('data-test="demo-status-popover"');
    expect(sharedChip).toContain('data-test="demo-status-exit"');
  });
});
