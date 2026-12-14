import { eq, inArray } from "drizzle-orm";
import type { Database } from "../db/database";
import {
  apiTokens,
  attributions,
  attributionRuns,
  auditLogs,
  caseEvents,
  cases,
  clusterHandoffs,
  llmProviders,
  playbooks,
  problemClusters,
  searchConnectors,
  sisterLinks,
  snapshots,
  trustPolicies,
  webhookDeliveries,
} from "../db/schema";
import { DEMO_TENANT_ID } from "./constants";
import { seedDemoAudit } from "./seed-audit";
import { seedDemoBase, type DemoSeedDeps } from "./seed-base";
import { seedDemoCases } from "./seed-cases";

/**
 * Removes every business row for the demo tenant while preserving identity
 * rows (`tenants`/`users`/`memberships`) and `setup_state`. Live sessions stay
 * valid across a reset because user ids never change.
 */
export async function wipeDemoTenant(db: Database): Promise<void> {
  // Include visitor-created cases, not just the fixed seed ids: their
  // timeline/attribution rows must be removed before `cases` (FK).
  const demoTenantCaseIds = db
    .select({ id: cases.id })
    .from(cases)
    .where(eq(cases.tenantId, DEMO_TENANT_ID));
  await db.unitOfWork((tx) => [
    tx.delete(auditLogs).where(eq(auditLogs.tenantId, DEMO_TENANT_ID)),
    tx.delete(webhookDeliveries).where(
      eq(webhookDeliveries.tenantId, DEMO_TENANT_ID),
    ),
    tx.delete(attributionRuns).where(eq(attributionRuns.tenantId, DEMO_TENANT_ID)),
    tx.delete(attributions).where(inArray(attributions.caseId, demoTenantCaseIds)),
    tx.delete(caseEvents).where(inArray(caseEvents.caseId, demoTenantCaseIds)),
    tx.delete(snapshots).where(eq(snapshots.tenantId, DEMO_TENANT_ID)),
    tx.delete(cases).where(eq(cases.tenantId, DEMO_TENANT_ID)),
    tx.delete(clusterHandoffs).where(
      eq(clusterHandoffs.tenantId, DEMO_TENANT_ID),
    ),
    tx.delete(problemClusters).where(
      eq(problemClusters.tenantId, DEMO_TENANT_ID),
    ),
    tx.delete(playbooks).where(eq(playbooks.tenantId, DEMO_TENANT_ID)),
    tx.delete(llmProviders).where(eq(llmProviders.tenantId, DEMO_TENANT_ID)),
    tx.delete(searchConnectors).where(eq(searchConnectors.tenantId, DEMO_TENANT_ID)),
    tx.delete(sisterLinks).where(eq(sisterLinks.tenantId, DEMO_TENANT_ID)),
    tx.delete(trustPolicies).where(eq(trustPolicies.tenantId, DEMO_TENANT_ID)),
    tx.delete(apiTokens).where(eq(apiTokens.tenantId, DEMO_TENANT_ID)),
  ]);
}

/** Full demo reset: wipe business rows, then rebuild the narrative. */
export async function seedDemoData(
  db: Database,
  deps: DemoSeedDeps,
): Promise<void> {
  await wipeDemoTenant(db);
  await seedDemoBase(db, deps);
  await seedDemoCases(db, deps);
  await seedDemoAudit(db);
}
