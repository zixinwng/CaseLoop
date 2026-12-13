// @vitest-environment happy-dom
import { setActivePinia, createPinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireAuthGuard, routes } from "./router";

vi.mock("./stores/auth", () => ({
  useAuthStore: () => ({
    user: null,
    fetchMe: async () => {},
    needsSetup: async () => false,
  }),
}));

describe("routes", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("keeps the landing public and the dashboard under /dashboard", () => {
    expect(routes.some((r) => r.path === "/" && r.name === "landing")).toBe(true);
    const home = routes.find((r) => r.name === "home")!;
    expect(home.children!.some((c) => c.path === "dashboard" && c.name === "dashboard")).toBe(true);
    expect(home.children!.some((c) => c.path === "" && c.name === "dashboard")).toBe(false);
  });

  it("lets / through and redirects /dashboard to login", async () => {
    expect(await requireAuthGuard({ path: "/", fullPath: "/" } as never)).toBe(true);
    expect(
      await requireAuthGuard({ path: "/dashboard", fullPath: "/dashboard" } as never),
    ).toEqual({ path: "/login", query: { redirect: "/dashboard" } });
  });

  it("exposes cluster, integration and legacy redirect routes", () => {
    const home = routes.find((r) => r.name === "home")!;
    const children = home.children!;
    const paths = children.map((child) => child.path);

    expect(paths).toContain("clusters");
    expect(paths).toContain("clusters/:id");
    expect(paths).toContain("admin/integrations");
    expect(paths).not.toContain("patrol");

    const legacy = children.find(
      (child) => child.path === "admin/qj-integration",
    ) as { redirect?: unknown } | undefined;
    expect(legacy?.redirect).toBe("/admin/integrations");
  });
});
