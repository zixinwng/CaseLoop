// @vitest-environment happy-dom
import { createApp, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import AccountMenu, { type AccountMenuAction } from "./AccountMenu.vue";

afterEach(() => {
  document.body.innerHTML = "";
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
});

function mountMenu() {
  const selected = vi.fn();
  const actions: AccountMenuAction[] = [
    { command: "tokens", label: "访问令牌" },
    { command: "logout", label: "退出登录", divided: true },
  ];
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp({
    setup() {
      return () =>
        h(AccountMenu, {
          name: "Demo Admin",
          email: "demo-admin@caseloop.dev",
          avatar: "D",
          ariaLabel: "账号菜单: Demo Admin",
          triggerLabel: "账号菜单",
          actions,
          onSelect: selected,
        });
    },
  });
  app.mount(el);
  return { app, selected };
}

describe("AccountMenu", () => {
  it("opens the menu and emits the chosen command", async () => {
    const { app, selected } = mountMenu();
    document.querySelector<HTMLButtonElement>("[data-test='sidebar-account-trigger']")!.click();
    await nextTick();
    const items = document.querySelectorAll<HTMLButtonElement>(".account-menu__item");
    expect(items).toHaveLength(2);
    items[1]!.click();
    await nextTick();
    expect(selected).toHaveBeenCalledWith("logout");
    expect(document.querySelector("[data-test='sidebar-account-menu']")).toBeNull();
    app.unmount();
  });

  it("closes when Escape is pressed", async () => {
    const { app } = mountMenu();
    document.querySelector<HTMLButtonElement>("[data-test='sidebar-account-trigger']")!.click();
    await nextTick();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(document.querySelector("[data-test='sidebar-account-menu']")).toBeNull();
    app.unmount();
  });
});
