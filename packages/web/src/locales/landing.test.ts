import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import zhCN from "./zh-CN";

const landing = zhCN.page.landing;

function hasLocaleMessage(key: string): boolean {
  let value: unknown = zhCN;
  for (const segment of key.split(".")) {
    if (typeof value !== "object" || value === null || !(segment in value)) {
      return false;
    }
    value = (value as Record<string, unknown>)[segment];
  }
  return value !== undefined;
}

describe("landing locale messages", () => {
  it("compiles messages that contain an at-sign literally", () => {
    expect(i18n.global.t("page.landing.dev.points.0")).toContain(
      "@caseloop/api-client",
    );
  });

  it("resolves every landing key used by the page and sample components", () => {
    const componentDir = resolve(process.cwd(), "src/components/landing");
    const files = [
      resolve(process.cwd(), "src/pages/LandingPage.vue"),
      ...readdirSync(componentDir)
        .filter((file) => file.endsWith(".vue"))
        .map((file) => resolve(componentDir, file)),
    ];
    const keys = [
      ...new Set(
        files.flatMap((file) =>
          [...readFileSync(file, "utf8").matchAll(/["'`](page\.landing\.[A-Za-z0-9_.]+)["'`]/g)].map(
            (match) => match[1]!,
          ),
        ),
      ),
    ];
    expect(keys.length).toBeGreaterThan(0);
    const missing = keys.filter((key) => !hasLocaleMessage(key));
    expect(missing).toEqual([]);
  });

  it("uses the confirmed multi-source and one-click AI report hero", () => {
    expect(landing.hero.titleLines).toEqual([
      "搜索问题，",
      "从发现到修复",
      "每一步都有下文",
    ]);
    expect(landing.hero.subtitle).toBe(
      "CaseLoop 汇聚多种来源的搜索问题，自动去重归簇，一键获取 AI 归因报告；人工确认后即可推进修复，并持续跟踪验证结果。",
    );
    expect(landing.hero.subtitle).not.toMatch(/QueryJudge|RulePilot/u);
  });

  it("keeps the complete eight-section narrative and sample disclosures", () => {
    expect(landing.facts.items).toHaveLength(4);
    expect(landing.problem.rows).toHaveLength(3);
    expect(landing.how.steps).toHaveLength(3);
    expect(landing.trust.gates).toHaveLength(4);
    expect(landing.responsibilities.rows).toHaveLength(4);
    expect(landing.compare.rows).toHaveLength(5);
    expect(landing.faq.items).toHaveLength(6);
    expect(landing.facts.note).toBe("以上为产品能力，不是客户数据。");
    expect(landing.how.sample).toContain("示例数据");
    expect(landing.results.sample).toContain("示例数据");
  });

  it("describes only daily demo resets without a clock time or timezone", () => {
    const serialized = JSON.stringify(landing);
    expect(serialized).toContain("演示数据每日重置");
    expect(serialized).not.toMatch(/\b\d{1,2}:\d{2}\b|UTC/iu);
  });
});
