/**
 * Wire DTOs shared by the web pages. Dates arrive as ISO strings over JSON,
 * even though the worker serializes Date objects.
 */

export type AttributionCategory =
  | "分词"
  | "同义词"
  | "召回"
  | "排序"
  | "数据"
  | "前端"
  | "其他";

export type AttributionStatus = "proposed" | "confirmed" | "rejected";

export type AttributionProposedBy = "human" | "agent";

export interface AttributionDto {
  id: string;
  caseId: string;
  category: AttributionCategory;
  hypothesis: string;
  confidence: number | null;
  /** Self-contained JSON evidence; shape depends on who proposed it. */
  evidence: unknown;
  status: AttributionStatus;
  proposedBy: AttributionProposedBy;
  createdAt: string;
}

/** Detail read model for the newest attribution playbook run. */
export interface AttributionRunSummary {
  id: string;
  status: "running" | "completed" | "failed";
  llmError: string | null;
  createdAt: string;
}

export type QjJudgingMode = "human_llm" | "llm_panel" | "llm_cascade";

/** qjsIntegration.get response; the token is always a mask or empty. */
export interface QjIntegration {
  configured: boolean;
  baseUrl?: string;
  projectId?: string;
  judgingMode?: QjJudgingMode;
  llmConfigIds?: string[];
  token: string;
}
