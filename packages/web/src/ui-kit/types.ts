// GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT
export interface NavItem {
  id: string;
  label: string;
  to: string;
  badge?: number | string | null;
  exact?: boolean;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export type StatusTone =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "danger"
  | "info";

export interface DemoNoticeCopy {
  title: string;
  shortLabel: string;
  body: string;
  exitLabel: string;
}
