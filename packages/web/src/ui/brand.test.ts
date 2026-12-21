import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8");

describe("CaseLoop brand assets", () => {
  it("ships light, dark and mark logo variants without baked backgrounds", () => {
    for (const [file, colors] of [
      ["src/assets/brand/logo-light.svg", ["#042974", "#0068FE"]],
      ["src/assets/brand/logo-dark.svg", ["#FAFBFD", "#5BA3FE"]],
    ] as const) {
      expect(existsSync(resolve(process.cwd(), file))).toBe(true);
      const svg = read(file);
      expect(svg).not.toContain("<metadata");
      expect(svg).not.toContain("L1728");
      expect(svg).toContain("<mask");
      for (const color of colors) expect(svg).toContain(color);
    }
    const mark = read("src/assets/brand/logo-mark.svg");
    expect(mark).toContain("#0068FE");
    expect(mark).toContain("#FFFFFF");
  });

  it("renders the responsive logo in BrandLockup and switches for dark theme", () => {
    const source = read("src/ui/BrandLockup.vue");
    expect(source).toContain("logo-light.svg");
    expect(source).toContain("logo-dark.svg");
    expect(source).toContain("logo-mark.svg");
    expect(source).toContain("useTheme");
    expect(source).toContain("<img");
  });

  it("uses the mark as the app favicon", () => {
    const favicon = read("public/favicon.svg");
    expect(favicon).toContain('aria-label="CaseLoop"');
    expect(favicon).toMatch(/viewBox="0 0 32 32"/);
    expect(favicon).toContain("#0068FE");
  });

  it("shows the brand on auth screens", () => {
    for (const page of ["src/pages/LoginPage.vue", "src/pages/SetupPage.vue"]) {
      const source = read(page);
      expect(source).toContain("BrandLockup");
    }
  });
});
