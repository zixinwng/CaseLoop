import { readFileSync, readdirSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(process.cwd(), "src");
const STYLE_EXTENSIONS = [".vue", ".css"];
const RAW_COLOR_OWNERS = new Set(["src/ui/tokens.css"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = resolve(dir, name);
    return statSync(full).isDirectory()
      ? walk(full)
      : STYLE_EXTENSIONS.some((extension) => full.endsWith(extension))
        ? [full]
        : [];
  });
}

function styleFiles(): Array<{ path: string; source: string }> {
  return walk(SRC)
    .map((file) => ({
      path: relative(SRC, file).split(sep).join("/"),
      source: readFileSync(file, "utf8"),
    }))
    .filter(({ path }) => !path.startsWith("ui-kit/"))
    .map((file) => ({ ...file, path: `src/${file.path}` }));
}

const files = styleFiles();

function offenders(pattern: RegExp, allowed: Set<string> = new Set()): string[] {
  return files
    .filter(({ path, source }) => !allowed.has(path) && pattern.test(source))
    .map(({ path }) => path);
}

describe("QueryJudge DESIGN.md contract", () => {
  it("keeps raw colors in the token file", () => {
    expect(offenders(/#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/, RAW_COLOR_OWNERS)).toEqual([]);
  });

  it("does not use gradients or glassmorphism", () => {
    expect(offenders(/(?:linear|radial)-gradient\s*\(|backdrop-filter\s*:/)).toEqual([]);
  });

  it("keeps border radii on the token scale", () => {
    expect(offenders(/border-radius:\s*\d+px\b/)).toEqual([]);
  });

  it("only uses the loaded Inter weights", () => {
    const bad: string[] = [];
    for (const { path, source } of files) {
      for (const match of source.matchAll(/font-weight:\s*([^;}\n]+)/g)) {
        const value = match[1]?.trim();
        if (!["400", "500", "600", "700"].includes(value ?? "")) {
          bad.push(`${path}: font-weight: ${value}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("keeps focus outlines and avoids transition: all", () => {
    expect(offenders(/outline:\s*(?:none|0)\b|transition:\s*all\b/)).toEqual([]);
  });

  it("uses borders instead of inset accent shadows for selected indicators", () => {
    expect(offenders(/box-shadow:\s*inset[^;]*var\(--accent\)/)).toEqual([]);
  });

  it("keeps cards flat instead of using card shadows", () => {
    expect(offenders(/(?<![-\w])box-shadow:\s*var\(--shadow-(card|sm)\)/)).toEqual([]);
  });

  it("applies the 6px control and 8px panel geometry", () => {
    const tokens = files.find(({ path }) => path === "src/ui/tokens.css");
    expect(tokens?.source).toContain("--radius-md: 6px;");
    expect(tokens?.source).toContain("--radius-lg: 8px;");
  });

  it("converges the shared shell typography and active indicator", () => {
    const ui = files.find(({ path }) => path === "src/ui/ui.css");
    expect(ui?.source).toContain(".sl-page-header__title");
    expect(ui?.source).toContain("font-size: 22px;");
    expect(ui?.source).toContain(".sl-nav__link.is-active::before");
    expect(ui?.source).toContain("letter-spacing: 0.08em;");
  });
});
