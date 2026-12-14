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

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

interface ClusterFixturePayload {
  cluster: Record<string, unknown>;
  cases: Record<string, unknown>[];
}

function clusterPayload(payload: unknown): ClusterFixturePayload {
  const root = record(payload);
  const cases = Array.isArray(root.cases)
    ? root.cases.map((item) => record(item))
    : [];
  return { cluster: record(root.cluster), cases };
}

function clusterCategory(text: string): string {
  if (
    text.includes("耳机") ||
    text.includes("帐篷") ||
    text.includes("零结果") ||
    text.includes("召回")
  ) {
    return "recall";
  }
  if (
    text.includes("大衣") ||
    text.includes("同义词") ||
    text.includes("品牌") ||
    text.includes("型号") ||
    text.includes("缩写")
  ) {
    return "synonym";
  }
  if (text.includes("猫粮") || text.includes("排序")) return "ranking";
  if (text.includes("空调") || text.includes("属性") || text.includes("数据")) {
    return "data";
  }
  if (text.includes("前端") || text.includes("展示")) return "frontend";
  if (text.includes("分词")) return "tokenization";
  return "other";
}

const CLUSTER_COPY: Record<
  string,
  { summary: string; recommendation: string }
> = {
  recall: {
    summary: "核心词索引与召回策略未覆盖目标商品，导致相关结果缺失。",
    recommendation: "补齐核心词索引回流，并复核类目过滤条件。",
  },
  synonym: {
    summary: "品牌或型号的中英文写法未建立同义词扩展。",
    recommendation: "补充品牌英文缩写到中文型号的双向同义词映射。",
  },
  ranking: {
    summary: "类目属性未参与排序，规格不匹配的商品排到前面。",
    recommendation: "将容量、规格等属性纳入排序权重并回归验证。",
  },
  data: {
    summary: "商品标题或属性数据缺失，影响召回与筛选。",
    recommendation: "清洗并补全商品属性数据后重新评测。",
  },
  frontend: {
    summary: "前端展示或接口层字段缺失，导致结果展示异常。",
    recommendation: "修复展示字段映射并补充接口契约测试。",
  },
  tokenization: {
    summary: "查询分词或词权重错误，导致意图识别偏移。",
    recommendation: "调整分词词典与词权重，补充查询回归集。",
  },
  other: {
    summary: "共性根因尚不明确，需要结合更多证据复核。",
    recommendation: "补充代表性查询与快照证据后再次运行归因。",
  },
};

/** Deterministic cluster-level attribution for the demo LLM. */
function demoClusterContent(payload: unknown): string {
  const { cluster, cases } = clusterPayload(payload);
  const queries = cases.map((item) => stringOf(item.query));
  const text = [
    stringOf(cluster.title),
    ...queries,
    ...cases.flatMap((item) => [
      ...(Array.isArray(item.symptomTags)
        ? item.symptomTags.map(stringOf)
        : []),
      ...(Array.isArray(item.reasons) ? item.reasons.map(stringOf) : []),
    ]),
  ].join(" ");

  const category = clusterCategory(text);
  const copy = CLUSTER_COPY[category] ?? CLUSTER_COPY.other!;
  const title =
    stringOf(cluster.title).trim() !== ""
      ? stringOf(cluster.title).trim()
      : `${queries[0] ?? "搜索问题"} 的共性问题簇`;
  const evidenceRefs: string[] = [];
  for (const item of cases.slice(0, 3)) {
    const caseId = stringOf(item.caseId);
    if (caseId !== "") evidenceRefs.push(`case:${caseId}`);
  }
  for (const item of cases.slice(0, 2)) {
    const snapshotId = stringOf(item.snapshotId);
    if (snapshotId !== "") evidenceRefs.push(`snapshot:${snapshotId}`);
  }

  return JSON.stringify({
    title,
    root_cause_category: category,
    root_cause_summary: copy.summary,
    confidence: category === "other" ? 68 : 86,
    evidence_refs: evidenceRefs,
    recommendation: copy.recommendation,
    // Demo merge suggestions come from seeded data, not fixture guesses.
    suggested_merge_cluster_ids: [],
  });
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

  if (system.includes("根因归纳助手") || system.includes("共性问题簇")) {
    return demoClusterContent(payload);
  }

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
