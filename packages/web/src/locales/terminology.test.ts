import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import zhCN from "./zh-CN";

const root = resolve(process.cwd(), "src");

const BANNED: { label: string; pattern: RegExp }[] = [
  { label: "姊妹系统", pattern: /姊妹系统/u },
  { label: "姊妹项目", pattern: /姊妹项目/u },
  { label: "bad case", pattern: /bad\s*case/iu },
  { label: "案件", pattern: /案件/u },
  { label: "台账", pattern: /台账/u },
  { label: "variant_key", pattern: /variant_key/u },
  { label: "query_hash", pattern: /query_hash/u },
  { label: "all_decisions", pattern: /all_decisions/u },
  { label: "L1/L2/L3", pattern: /\bL[123]\b/u },
  { label: "Embedding", pattern: /Embedding/u },
  { label: "triaged", pattern: /triaged/iu },
  { label: "reopened", pattern: /reopened/iu },
  { label: "Case", pattern: /\bCase\b/u },
];

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
  return out;
}

function vueFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      vueFiles(path, out);
    } else if (entry.endsWith(".vue")) {
      out.push(path);
    }
  }
  return out;
}

/** Only template text nodes: scripts, styles, comments and attributes are not display copy. */
function templateText(source: string): string[] {
  const withoutScripts = source
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<!--[\s\S]*?-->/gu, " ")
    // Interpolations are code (i18n keys, expressions), not display copy.
    .replace(/\{\{[\s\S]*?\}\}/gu, " ");
  const template = withoutScripts;
  const pieces = template
    .replace(/<[^>]*>/gu, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return pieces;
}

function violations(
  file: string,
  values: readonly string[],
): { file: string; term: string; context: string }[] {
  const found: { file: string; term: string; context: string }[] = [];
  for (const value of values) {
    for (const banned of BANNED) {
      if (!banned.pattern.test(value)) continue;
      found.push({
        file,
        term: banned.label,
        context: value.length > 80 ? `${value.slice(0, 77)}...` : value,
      });
    }
  }
  return found;
}

describe("canonical Chinese terminology", () => {
  it("has no banned display copy in locale values", () => {
    const found = violations("zh-CN.ts", collectStrings(zhCN));
    expect(found, JSON.stringify(found, null, 2)).toEqual([]);
  });

  it("has no banned display copy in Vue template text", () => {
    const found = vueFiles(root).flatMap((file) =>
      violations(
        relative(root, file),
        templateText(readFileSync(file, "utf8")),
      ),
    );
    expect(found, JSON.stringify(found, null, 2)).toEqual([]);
  });

  it("keeps the demo banner copy aligned with RulePilot", () => {
    expect(zhCN.layout.demo).toEqual({
      title: "演示模式",
      banner: "当前为演示数据，将定时重置，部分操作已受限。",
      back: "返回介绍页",
    });
  });

  it("keeps the canonical glossary", () => {
    const all = collectStrings(zhCN).join("\n");
    for (const term of [
      "问题",
      "问题簇",
      "查询指纹",
      "实验分组",
      "待归因",
      "复发",
      "自动聚合",
      "向量聚类",
      "外部系统",
    ]) {
      expect(all, term).toContain(term);
    }
  });
});
