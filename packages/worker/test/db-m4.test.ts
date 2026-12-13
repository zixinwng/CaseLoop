/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {
  env,
  applyD1Migrations,
  type D1Migration,
} from "cloudflare:test";
import { beforeAll, describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createDb } from "../src/adapters/cloudflare/db";
import { llmProviders } from "@caseloop/core/db/schema";
import type { Env } from "../src/env";

const testEnv = env as unknown as Env;

beforeAll(async () => {
  await applyD1Migrations(
    testEnv.DB,
    testEnv.TEST_MIGRATIONS as unknown as D1Migration[],
  );
});

describe("m4 schema", () => {
  it("llm_providers roundtrips nullable fields and boolean enabled", async () => {
    const db = createDb(testEnv);
    const tenantId = crypto.randomUUID();

    const id = crypto.randomUUID();
    await db.insert(llmProviders).values({
      id,
      tenantId,
      name: "Workers AI",
      purpose: "attribution",
      type: "workers_ai",
      model: "@cf/meta/llama-3.1-8b-instruct",
    });

    const [row] = await db
      .select()
      .from(llmProviders)
      .where(eq(llmProviders.id, id));
    expect(row).toMatchObject({
      id,
      tenantId,
      name: "Workers AI",
      purpose: "attribution",
      type: "workers_ai",
      baseUrl: null,
      model: "@cf/meta/llama-3.1-8b-instruct",
      apiKey: null,
      enabled: true,
    });

    const openaiId = crypto.randomUUID();
    await db.insert(llmProviders).values({
      id: openaiId,
      tenantId,
      name: "OpenAI compat",
      purpose: "attribution",
      type: "openai_compat",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o-mini",
      apiKey: "enc:v1:iv:ct",
      enabled: false,
    });

    const [openai] = await db
      .select()
      .from(llmProviders)
      .where(eq(llmProviders.id, openaiId));
    expect(openai.baseUrl).toBe("https://api.example.com/v1");
    expect(openai.apiKey).toBe("enc:v1:iv:ct");
    expect(openai.enabled).toBe(false);
  });
});
