import { describe, expect, it } from "vitest";
import {
  clampPage,
  isDrawerViewport,
  isPhoneViewport,
  pageRows,
  resolveTableState,
} from "./ui";

describe("resolveTableState", () => {
  it("keeps loading, error, empty and rows mutually exclusive", () => {
    expect(
      resolveTableState({ loading: true, error: null, rowCount: 0 }),
    ).toBe("loading");
    expect(
      resolveTableState({ loading: false, error: "boom", rowCount: 0 }),
    ).toBe("error");
    expect(
      resolveTableState({ loading: false, error: null, rowCount: 0 }),
    ).toBe("empty");
    expect(
      resolveTableState({ loading: false, error: null, rowCount: 2 }),
    ).toBe("rows");
  });

  it("errors replace stale rows and loading hides the empty state", () => {
    expect(
      resolveTableState({ loading: true, error: "boom", rowCount: 5 }),
    ).toBe("error");
    expect(
      resolveTableState({ loading: true, error: null, rowCount: 0 }),
    ).toBe("loading");
  });
});

describe("responsive breakpoints", () => {
  it("switches to cards below 640 and to a drawer below 960", () => {
    expect(isPhoneViewport(639)).toBe(true);
    expect(isPhoneViewport(640)).toBe(false);
    expect(isDrawerViewport(959)).toBe(true);
    expect(isDrawerViewport(960)).toBe(false);
  });
});

describe("pagination helpers", () => {
  it("clamps the active page and slices rows", () => {
    expect(clampPage(0, 25, 10)).toBe(1);
    expect(clampPage(9, 25, 10)).toBe(3);
    expect(pageRows([1, 2, 3, 4], 2, 2)).toEqual([3, 4]);
  });
});
