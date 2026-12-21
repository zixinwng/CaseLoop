import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/ui/tokens.css"), "utf8");

function block(start: string, end?: string): string {
  const from = css.indexOf(start);
  const to = end === undefined ? css.length : css.indexOf(end);
  return css.slice(from, to === -1 ? css.length : to);
}

function token(source: string, name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(source);
  if (match === null) throw new Error(`missing token --${name}`);
  return match[1]!.trim();
}

const light = block(":root {", "html.dark {");
const dark = block("html.dark {");

function rgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const left = luminance(a);
  const right = luminance(b);
  const high = Math.max(left, right);
  const low = Math.min(left, right);
  return (high + 0.05) / (low + 0.05);
}

describe("workbench tokens", () => {
  it("uses the teal theme, 4/6/8 radii and QueryJudge DESIGN.md status tokens", () => {
    expect(token(light, "bg")).toBe("#F7F8FA");
    expect(token(dark, "bg")).toBe("#0B0D11");
    expect(token(light, "accent")).toBe("#0E7490");
    expect(token(dark, "accent")).toBe("#22D3EE");
    expect(token(light, "warning")).toBe("#EA580C");
    expect(token(light, "danger")).toBe("#DC2626");
    expect(token(dark, "success")).toBe("#34D399");
    expect(token(light, "grade-2")).toBe("#0369A1");
    expect(token(dark, "grade-3")).toBe("#34D399");
    expect(token(light, "radius-xs")).toBe("4px");
    expect(token(light, "radius-sm")).toBe("6px");
    expect(token(light, "radius-md")).toBe("6px");
    expect(token(light, "radius")).toBe("6px");
    expect(token(light, "radius-lg")).toBe("8px");
    expect(token(light, "radius-full")).toBe("9999px");
    expect(token(light, "shell-header")).toBe("56px");
    expect(token(light, "shell-header-phone")).toBe("48px");
    expect(token(light, "shell-aside")).toBe("220px");
    expect(token(light, "nav-item-height")).toBe("36px");
  });

  it("meets WCAG AA contrast in both themes", () => {
    const pairs: [string, string, number][] = [
      [token(light, "text"), token(light, "bg"), 4.5],
      [token(light, "text-muted"), token(light, "bg"), 4.5],
      [token(light, "accent"), token(light, "surface"), 4.5],
      [token(light, "accent"), token(light, "bg"), 3],
      [token(dark, "text"), token(dark, "bg"), 4.5],
      [token(dark, "text-muted"), token(dark, "bg"), 4.5],
      [token(dark, "accent"), token(dark, "surface"), 4.5],
      [token(dark, "accent"), token(dark, "bg"), 4.5],
    ];
    for (const [foreground, background, minimum] of pairs) {
      const ratio = contrast(foreground, background);
      expect(
        ratio,
        `${foreground} on ${background} = ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(minimum);
    }
  });
});
