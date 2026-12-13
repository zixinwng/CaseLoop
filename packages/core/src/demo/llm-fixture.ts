export interface DemoLlmMessage {
  role: string;
  content: string;
}

/** Validates an OpenAI-style body and returns its messages, or null. */
export function demoLlmMessages(body: unknown): DemoLlmMessage[] | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const messages = (body as { messages?: unknown }).messages;
  if (
    !Array.isArray(messages) ||
    messages.length === 0 ||
    !messages.every(
      (message) =>
        message !== null &&
        typeof message === "object" &&
        typeof (message as { role?: unknown }).role === "string" &&
        typeof (message as { content?: unknown }).content === "string",
    )
  ) {
    return null;
  }
  return messages as DemoLlmMessage[];
}

function fencedJson(content: string): unknown {
  const match = content.match(/```json\s*([\s\S]*?)```/);
  const raw = match?.[1]?.trim() ?? content.trim();
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function queryOf(value: unknown): string {
  const query = record(value).query;
  return typeof query === "string" ? query : "";
}

function attributionCategory(query: string): string {
  if (query.includes("耳机") || query.includes("帐篷")) return "召回";
  if (query.includes("大衣")) return "同义词";
  if (query.includes("猫粮")) return "排序";
  if (query.includes("空调")) return "数据";
  return "其他";
}

/**
 * Deterministic OpenAI-compatible assistant content for the demo LLM.
 * It never calls a model or the network; the response is derived only from
 * the system prompt and the fenced JSON in the last user message.
 */
export function demoLlmContent(messages: DemoLlmMessage[]): string {
  const system = messages.find((message) => message.role === "system")?.content ?? "";
  const user = [...messages].reverse().find((message) => message.role === "user");
  const payload = user === undefined ? undefined : fencedJson(user.content);

  if (system.includes("badcase 归因助手")) {
    const query = queryOf(payload);
    const category = attributionCategory(query);
    return JSON.stringify({
      category,
      confidence: category === "其他" ? 68 : 86,
      hypothesis:
        category === "召回"
          ? "索引或召回策略没有覆盖该查询的核心商品，需要检查类目和过滤条件。"
          : "该查询的类目意图与结果排序不一致，需要检查同义词、属性与排序权重。",
      evidenceRefs: ["latest_snapshot", "snapshot_diff", "query_features"],
    });
  }

  return JSON.stringify({ ok: true });
}
