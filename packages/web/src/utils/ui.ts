/** Shared workbench UI state helpers (pure and unit-tested). */

export type TableState = "loading" | "error" | "empty" | "rows";

export interface TableStateInput {
  loading: boolean;
  error?: string | null;
  rowCount: number;
}

/**
 * Loading, error, empty and rows are mutually exclusive. An error replaces
 * stale rows; loading hides the empty state; zero finished rows show empty.
 */
export function resolveTableState(input: TableStateInput): TableState {
  if (input.error !== undefined && input.error !== null && input.error !== "") {
    return "error";
  }
  if (input.loading) return "loading";
  return input.rowCount === 0 ? "empty" : "rows";
}

/** The table switches to labeled cards below this width. */
export const PHONE_BREAKPOINT = 640;

/** The sidebar collapses into a drawer below this width. */
export const DRAWER_BREAKPOINT = 960;

export function isPhoneViewport(width: number): boolean {
  return width < PHONE_BREAKPOINT;
}

export function isDrawerViewport(width: number): boolean {
  return width < DRAWER_BREAKPOINT;
}

/** Clamp a page number into `[1, pageCount]` (pageCount at least 1). */
export function clampPage(page: number, rowCount: number, pageSize: number): number {
  const pageCount = Math.max(1, Math.ceil(rowCount / Math.max(1, pageSize)));
  return Math.min(Math.max(1, page), pageCount);
}

/** Slice rows for the active page without mutating the input. */
export function pageRows<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): T[] {
  const safeSize = Math.max(1, pageSize);
  const active = clampPage(page, rows.length, safeSize);
  return rows.slice((active - 1) * safeSize, active * safeSize);
}
