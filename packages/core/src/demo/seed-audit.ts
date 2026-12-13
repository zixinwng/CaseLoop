import { eq } from "drizzle-orm";
import type { Database } from "../db/database";
import { auditLogs } from "../db/schema";
import {
  DEMO_ADMIN_USER_ID,
  DEMO_CONNECTOR_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_TENANT_ID,
} from "./constants";

const HOUR = 3_600_000;

function at(hoursAgo: number): Date {
  return new Date(Date.now() - hoursAgo * HOUR);
}

/** A small, deterministic audit trail for the demo tenant. */
export async function seedDemoAudit(db: Database): Promise<void> {
  await db.unitOfWork((tx) => [
    tx.delete(auditLogs).where(eq(auditLogs.tenantId, DEMO_TENANT_ID)),
  ]);

  const entries = [
    { action: "case.create", entity: "case", entityId: "demo-case-01", userId: DEMO_MEMBER_USER_ID, detail: { input: { query: "无线蓝牙耳机" } } },
    { action: "case.transition", entity: "case", entityId: "demo-case-02", userId: DEMO_MEMBER_USER_ID, detail: { input: { toStatus: "attributed" } } },
    { action: "case.confirmAttribution", entity: "case", entityId: "demo-case-02", userId: DEMO_ADMIN_USER_ID, detail: { input: { attributionId: "demo-attr-02" } } },
    { action: "snapshot.capture", entity: "snapshot", entityId: "demo-snap-01-1", userId: DEMO_MEMBER_USER_ID, detail: { input: { connectorId: DEMO_CONNECTOR_ID } } },
    { action: "member.invite", entity: "membership", entityId: "demo-m-fake-1", userId: DEMO_ADMIN_USER_ID, detail: { input: { email: "lin.xiao@caseloop.dev", role: "member" } } },
    { action: "llmProvider.create", entity: "llm_provider", entityId: "demo-llm-attribution", userId: DEMO_ADMIN_USER_ID, detail: { input: { name: "演示 LLM · 归因", apiKey: "[redacted]" } } },
    { action: "connector.test", entity: "connector", entityId: DEMO_CONNECTOR_ID, userId: DEMO_MEMBER_USER_ID, detail: { input: { query: "无线蓝牙耳机" } } },
    { action: "trust.set", entity: "trust_policy", entityId: "case.confirmAttribution", userId: DEMO_ADMIN_USER_ID, detail: { input: { action: "case.confirmAttribution", trust: "confirm" } } },
  ];

  await db.unitOfWork((tx) =>
    entries.map((entry, index) =>
      tx.insert(auditLogs).values({
        id: `demo-audit-${index + 1}`,
        tenantId: DEMO_TENANT_ID,
        userId: entry.userId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        detail: JSON.stringify(entry.detail),
        createdAt: at(4 + index * 6),
      }),
    ),
  );
}
