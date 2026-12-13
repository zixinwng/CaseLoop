/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dispatchAction, type Actor } from "@caseloop/core/actions";
import { passwordHasher } from "../src/adapters/cloudflare/passwords";
import {
  auditLogs,
  sisterLinks,
  type MembershipRole,
} from "@caseloop/core/db/schema";
import { createDb } from "../src/adapters/cloudflare/db";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;
const db = createDb(testEnv);
const HEX_KEY = "0123456789abcdef".repeat(4);
const tenantId = "tenant-links";

function actor(
  role: MembershipRole = "tenant_admin",
  tenant = tenantId,
): Actor {
  return {
    type: "user",
    userId: "user-1",
    tenantId: tenant,
    role,
    authMethod: "session",
    scopes: ["*"],
  };
}

function run(
  name: string,
  input: unknown,
  options: { credentialKey?: string; as?: Actor } = {},
) {
  return dispatchAction(
    {
      db,
      services:
        options.credentialKey === undefined
          ? {}
          : { credentialKey: options.credentialKey },
      passwords: passwordHasher,
    },
    options.as ?? actor(),
    name,
    input,
  );
}

interface LinkDto {
  id: string;
  type: string;
  name: string;
  endpoint: string | null;
  has_token: boolean;
  config: Record<string, unknown>;
  enabled: boolean;
}

async function createLink(
  input: Record<string, unknown> = {},
): Promise<LinkDto> {
  return (await run(
    "sisterLink.create",
    {
      type: "queryjudge",
      name: "QueryJudge",
      endpoint: "https://qj.example.com",
      token: "qj-token",
      config: { project_id: "proj_1", default_max_score: 1.5 },
      ...input,
    },
    { credentialKey: HEX_KEY },
  )) as LinkDto;
}

beforeAll(async () => {
  await applyD1Migrations(
    testEnv.DB,
    testEnv.TEST_MIGRATIONS as unknown as D1Migration[],
  );
});

beforeEach(async () => {
  await db.delete(auditLogs);
  await db.delete(sisterLinks);
});

describe("sisterLink actions", () => {
  it("creates an encrypted link, never returning the token", async () => {
    const created = await createLink();
    expect(created).toMatchObject({
      type: "queryjudge",
      name: "QueryJudge",
      endpoint: "https://qj.example.com",
      has_token: true,
      config: { project_id: "proj_1", default_max_score: 1.5 },
      enabled: true,
    });
    expect(created).not.toHaveProperty("token");

    const [row] = await db.select().from(sisterLinks);
    expect(row?.tokenEncrypted).toMatch(/^enc:v1:/);
    expect(row?.tokenEncrypted).not.toContain("qj-token");
  });

  it("lists, updates, disables and deletes links", async () => {
    const created = await createLink();

    const listed = (await run("sisterLink.list", {})) as LinkDto[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: created.id, has_token: true });
    expect(listed[0]).not.toHaveProperty("token");

    const updated = (await run(
      "sisterLink.update",
      { id: created.id, name: "Renamed", token: null, enabled: false },
      { credentialKey: HEX_KEY },
    )) as LinkDto;
    expect(updated).toMatchObject({
      id: created.id,
      name: "Renamed",
      has_token: false,
      enabled: false,
    });
    const [row] = await db.select().from(sisterLinks);
    expect(row?.tokenEncrypted).toBeNull();

    expect(await run("sisterLink.delete", { id: created.id })).toEqual({
      ok: true,
    });
    expect(await db.select().from(sisterLinks)).toHaveLength(0);
  });

  it("enforces unique enabled QueryJudge project ids", async () => {
    await createLink();
    await expect(
      createLink({ name: "Second", token: "other" }),
    ).rejects.toMatchObject({ status: 422, code: "invalid_params" });
  });

  it("validates endpoints and rejects empty updates", async () => {
    await expect(
      createLink({ endpoint: "not-a-url" }),
    ).rejects.toMatchObject({ status: 422, code: "invalid_params" });

    const created = await createLink();
    await expect(
      run("sisterLink.update", { id: created.id }, { credentialKey: HEX_KEY }),
    ).rejects.toMatchObject({ status: 422, code: "invalid_params" });
  });

  it("fails closed with 503 when a token is supplied without CREDENTIAL_KEY", async () => {
    await expect(
      run("sisterLink.create", {
        type: "rulepilot",
        name: "RulePilot",
        token: "shared-secret",
      }),
    ).rejects.toMatchObject({
      status: 503,
      code: "encryption_not_configured",
    });
    expect(await db.select().from(sisterLinks)).toHaveLength(0);
  });

  it("scopes reads and writes to the tenant and audits mutations", async () => {
    const created = await createLink();

    await expect(
      run(
        "sisterLink.update",
        { id: created.id, name: "Hijack" },
        { credentialKey: HEX_KEY, as: actor("tenant_admin", "tenant-other") },
      ),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });

    await expect(
      run(
        "sisterLink.delete",
        { id: created.id },
        { as: actor("tenant_admin", "tenant-other") },
      ),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });

    expect(
      await run("sisterLink.list", {}, { as: actor("tenant_admin", "tenant-other") }),
    ).toEqual([]);

    const audits = await db.select().from(auditLogs);
    expect(audits.some((row) => row.action === "sisterLink.create")).toBe(true);
  });

  it("requires a write role", async () => {
    await expect(
      run(
        "sisterLink.create",
        {
          type: "rulepilot",
          name: "RP",
          token: "shared",
        },
        { credentialKey: HEX_KEY, as: actor("viewer") },
      ),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });
});
