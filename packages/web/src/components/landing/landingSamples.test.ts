import { createApp, nextTick, type Component } from "vue";
import { beforeEach, describe, expect, it } from "vitest";

import { i18n } from "../../i18n";
import AttributionResult from "./AttributionResult.vue";
import GovernanceFlow from "./GovernanceFlow.vue";
import HeroClusterProof from "./HeroClusterProof.vue";
import ResponsibilityCards from "./ResponsibilityCards.vue";

function mount(component: Component): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  createApp(component).use(i18n).mount(el);
  return el;
}

function panel(el: HTMLElement, key: string): HTMLElement | null {
  return el.querySelector<HTMLElement>(`#flow-panel-${key}`);
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("landing sample visuals", () => {
  it("labels the hero and result panels as sample data", () => {
    const hero = mount(HeroClusterProof);
    expect(hero.textContent).toContain("示例数据");
    expect(hero.textContent).toContain("品牌英文缩写与中文型号未互通");
    expect(hero.querySelector('a[href="#results"]')).not.toBeNull();

    document.body.innerHTML = "";
    const result = mount(AttributionResult);
    expect(result.textContent).toContain("示例数据");
    expect(result.textContent).toContain("根因摘要 · 同义词");
    expect(result.textContent).toContain("iphone16pro");
  });

  it("keeps human decisions explicit in every responsibility card", () => {
    const el = mount(ResponsibilityCards);
    const cards = el.querySelectorAll(".responsibility-card");
    expect(cards).toHaveLength(4);
    for (const card of cards) {
      expect(card.textContent).toContain("系统先做");
      expect(card.textContent).toContain("你来决定");
    }
    expect(el.textContent).toContain("建议合并不自动执行");
  });
});

describe("governance flow console", () => {
  it("shows three labelled steps and exposes only the selected panel", async () => {
    const el = mount(GovernanceFlow);
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

    expect(tabs).toHaveLength(3);
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      expect.stringContaining("多种来源入池"),
      expect.stringContaining("自动聚合与 AI 归因"),
      expect.stringContaining("人工确认并跟踪结果"),
    ]);
    expect(tabs.every((tab) => tab.tabIndex === 0)).toBe(true);
    expect(panel(el, "ingest")?.style.display).not.toBe("none");
    expect(panel(el, "attribute")?.style.display).toBe("none");

    tabs[1]?.click();
    await nextTick();
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(panel(el, "ingest")?.style.display).toBe("none");
    expect(panel(el, "attribute")?.style.display).not.toBe("none");

    el.querySelector<HTMLButtonElement>(".flow-next")?.click();
    await nextTick();
    expect(panel(el, "close")?.style.display).not.toBe("none");
    expect(el.querySelector('a[href="#results"]')?.textContent).toContain(
      "查看完整归因报告",
    );
  });
});
