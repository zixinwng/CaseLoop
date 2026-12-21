// @vitest-environment happy-dom
import { createApp, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import CommandPalette, { type CommandItem } from "./CommandPalette.vue";

afterEach(() => {
  document.body.innerHTML = "";
});

function mountPalette(initialOpen = true) {
  const open = ref(initialOpen);
  const runA = vi.fn();
  const runB = vi.fn();
  const items: CommandItem[] = [
    { id: "a", group: "导航", label: "总览", run: runA },
    { id: "b", group: "操作", label: "切换到深色主题", run: runB },
  ];
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp({
    setup() {
      return () =>
        h(CommandPalette, {
          open: open.value,
          items,
          title: "命令面板",
          searchPlaceholder: "搜索",
          emptyText: "没有匹配",
          hintNavigate: "选择",
          hintClose: "关闭",
          onClose: () => {
            open.value = false;
          },
        });
    },
  });
  app.mount(el);
  return { app, open, runA, runB };
}

describe("CommandPalette", () => {
  it("filters items and executes the selected command on Enter", async () => {
    const { app, runB } = mountPalette();
    await nextTick();
    const input = document.querySelector<HTMLInputElement>(".cmdk__input")!;
    input.value = "深色";
    input.dispatchEvent(new Event("input"));
    await nextTick();
    expect(document.querySelectorAll("[data-test='command-item']")).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(runB).toHaveBeenCalledTimes(1);
    app.unmount();
  });

  it("closes on Escape", async () => {
    const { app, open } = mountPalette();
    await nextTick();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(open.value).toBe(false);
    expect(document.querySelector("[data-test='command-palette']")).toBeNull();
    app.unmount();
  });

  it("moves selection with arrow keys and wraps", async () => {
    const { app, runB } = mountPalette();
    await nextTick();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(runB).toHaveBeenCalledTimes(1);
    app.unmount();
  });
});
