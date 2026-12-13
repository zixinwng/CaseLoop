/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  encryptCredential,
  loadCredentialKey,
} from "@caseloop/core/crypto/credentials";
import { sisterLinks } from "@caseloop/core/db/schema";
import { hmacSha256Hex } from "@caseloop/core/webhooks/signature";
import {
  resolveQueryJudgeTenant,
  resolveRulePilotTenant,
  resolveTenantBySignature,
  resolveTrafficLabTenant,
} from "@caseloop/core/webhooks/resolve";
import { createDb } from "../src/adapters/cloudflare/db";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const HEX_KEY = "0123456789abcdef".repeat(4);
const services = { credentialKey: HEX_KEY };

beforeAll(async () => {
  await applyD1Migrations(
    testEnv.DB,
    testEnv.TEST_MIGRATIONS as unknown as D1Migration[],
  );
});

beforeEach(async () => {
  await db.delete(sisterLinks);
});

async function seedLink(input: {
  tenantId: string;
  type: "queryjudge" | "rulepilot" | "trafficlab";
  secret: string;
  projectId?: string;
  enabled?: boolean;
}): Promise<void> {
  const key = await loadCredentialKey({ CREDENTIAL_KEY: HEX_KEY });
  if (key === null) throw new Error("test key missing");
  await db.insert(sisterLinks).values({
    id: crypto.randomUUID(),
    tenantId: input.tenantId,
    type: input.type,
    name: `${input.type} link`,
    endpoint: "https://sister.example.com",
    tokenEncrypted: await encryptCredential(key, input.secret),
    configJson:
      input.projectId === undefined
        ? null
        : JSON.stringify({ project_id: input.projectId }),
    enabled: input.enabled ?? true,
  });
}

async function sign(secret: string, raw: string): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, raw)}`;
}

describe("webhook tenant resolution", () => {
  it("uses a unique QueryJudge project_id mapping", async () => {
    await seedLink({
      tenantId: "tenant-a",
      type: "queryjudge",
      secret: "secret-a",
      projectId: "proj_a",
    });
    await seedLink({
      tenantId: "tenant-b",
      type: "queryjudge",
      secret: "secret-b",
      projectId: "proj_b",
    });

    const raw = '{"event":"round.completed"}';
    const resolved = await resolveQueryJudgeTenant(
      db,
      services,
      raw,
      await sign("secret-a", raw),
      "proj_a",
    );
    expect(resolved).toMatchObject({ status: "ok", tenantId: "tenant-a" });

    // A project mapping that does not match the signing secret is rejected.
    const mismatch = await resolveQueryJudgeTenant(
      db,
      services,
      raw,
      await sign("secret-a", raw),
      "proj_b",
    );
    expect(mismatch).toEqual({ status: "none" });
  });

  it("falls back to a signature scan when the project is unknown", async () => {
    await seedLink({
      tenantId: "tenant-a",
      type: "queryjudge",
      secret: "secret-a",
      projectId: "proj_a",
    });

    const raw = '{"event":"round.completed"}';
    const resolved = await resolveQueryJudgeTenant(
      db,
      services,
      raw,
      await sign("secret-a", raw),
      "proj_unknown",
    );
    expect(resolved).toMatchObject({ status: "ok", tenantId: "tenant-a" });
  });

  it("reports ambiguous_link when one secret matches two tenants", async () => {
    await seedLink({
      tenantId: "tenant-a",
      type: "rulepilot",
      secret: "same-secret",
    });
    await seedLink({
      tenantId: "tenant-b",
      type: "rulepilot",
      secret: "same-secret",
    });

    const raw = '{"event":"ruleset.published"}';
    const resolved = await resolveRulePilotTenant(
      db,
      services,
      raw,
      await sign("same-secret", raw),
    );
    expect(resolved).toEqual({ status: "ambiguous" });
  });

  it("is provider-scoped and returns none without an enabled link", async () => {
    await seedLink({
      tenantId: "tenant-a",
      type: "trafficlab",
      secret: "tl-secret",
    });
    await seedLink({
      tenantId: "tenant-a",
      type: "rulepilot",
      secret: "rp-secret",
      enabled: false,
    });

    const raw = '{"event":"experiment.concluded"}';
    expect(
      await resolveTrafficLabTenant(db, services, raw, await sign("tl-secret", raw)),
    ).toMatchObject({ status: "ok", tenantId: "tenant-a" });

    // A RulePilot signature cannot resolve a TrafficLab link.
    expect(
      await resolveRulePilotTenant(db, services, raw, await sign("rp-secret", raw)),
    ).toEqual({ status: "none" });

    // Ingest scans every enabled link type.
    expect(
      await resolveTenantBySignature(
        db,
        services,
        raw,
        await sign("tl-secret", raw),
      ),
    ).toMatchObject({ status: "ok", tenantId: "tenant-a" });

    await db.delete(sisterLinks);
    expect(
      await resolveTrafficLabTenant(db, services, raw, await sign("tl-secret", raw)),
    ).toEqual({ status: "none" });
  });
});
