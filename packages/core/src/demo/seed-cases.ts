import { eq, inArray } from "drizzle-orm";
import type { NormalizedItem } from "../connector/rest";
import type {
  Database,
  DatabaseBatch,
  DrizzleDb,
} from "../db/database";
import {
  attributions,
  attributionRuns,
  caseEvents,
  cases,
  problemClusters,
  snapshots,
  type AttributionCategory,
  type CaseStatus,
} from "../db/schema";
import {
  DEMO_CASES,
  demoResultsFor,
  type DemoCaseSpec,
  type DemoProduct,
} from "./fixtures";
import {
  DEMO_ADMIN_USER_ID,
  DEMO_CONNECTOR_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_PLAYBOOK_ID,
  DEMO_TENANT_ID,
} from "./constants";
import { computeQueryHash } from "../domain/query-hash";
import type { DemoSeedDeps } from "./seed-base";

type StatementBuilder = (tx: DrizzleDb) => DatabaseBatch;
type SnapshotTrigger = "enrichment" | "manual" | "ingest";

interface DemoAttributionSpec {
  id: string;
  caseId: string;
  category: AttributionCategory;
  hypothesis: string;
  confidence: number | null;
  status: "proposed" | "confirmed" | "rejected";
  proposedBy: "human" | "agent";
  ageHours: number;
}

const ATTRIBUTIONS: DemoAttributionSpec[] = [
  {
    id: "demo-attr-01",
    caseId: "demo-case-01",
    category: "召回",
    hypothesis: "核心词索引切换后商品未回流，导致零结果。",
    confidence: 88,
    status: "confirmed",
    proposedBy: "agent",
    ageHours: 260,
  },
  {
    id: "demo-attr-02",
    caseId: "demo-case-02",
    category: "召回",
    hypothesis: "羊毛大衣的类目召回策略把针织衫误扩进来。",
    confidence: 91,
    status: "confirmed",
    proposedBy: "agent",
    ageHours: 190,
  },
  {
    id: "demo-attr-03",
    caseId: "demo-case-02",
    category: "排序",
    hypothesis: "排序权重更偏向销量，导致针织衫排到前面。",
    confidence: 62,
    status: "rejected",
    proposedBy: "agent",
    ageHours: 180,
  },
  {
    id: "demo-attr-04",
    caseId: "demo-case-05",
    category: "排序",
    hypothesis: "大包装猫粮的销量权重低于小包装，排序被压低。",
    confidence: 76,
    status: "confirmed",
    proposedBy: "agent",
    ageHours: 120,
  },
  {
    id: "demo-attr-05",
    caseId: "demo-case-06",
    category: "数据",
    hypothesis: "部分空调商品缺少匹数属性，无法被 1.5 匹查询召回。",
    confidence: null,
    status: "confirmed",
    proposedBy: "human",
    ageHours: 280,
  },
  {
    id: "demo-attr-06",
    caseId: "demo-case-07",
    category: "召回",
    hypothesis: "帐篷类目词与户外装备词发生混召，天幕挤占结果。",
    confidence: 83,
    status: "confirmed",
    proposedBy: "agent",
    ageHours: 140,
  },
  {
    id: "demo-attr-07",
    caseId: "demo-case-08",
    category: "排序",
    hypothesis: "容量字段未参与排序，50ml 规格被 100ml 压制。",
    confidence: null,
    status: "confirmed",
    proposedBy: "human",
    ageHours: 80,
  },
  {
    id: "demo-attr-08",
    caseId: "demo-case-11",
    category: "数据",
    hypothesis: "尺码属性存在 42/42码 两种写法，过滤条件未归一化。",
    confidence: 79,
    status: "confirmed",
    proposedBy: "agent",
    ageHours: 160,
  },
  {
    id: "demo-attr-09",
    caseId: "demo-case-12",
    category: "同义词",
    hypothesis: "耶加雪菲未配置为咖啡豆产地的同义词。",
    confidence: null,
    status: "confirmed",
    proposedBy: "human",
    ageHours: 220,
  },
  {
    id: "demo-attr-10",
    caseId: "demo-case-03",
    category: "召回",
    hypothesis: "儿童保温杯的年龄段过滤条件过宽，混入成人款。",
    confidence: 86,
    status: "proposed",
    proposedBy: "agent",
    ageHours: 20,
  },
  {
    id: "demo-attr-11",
    caseId: "demo-case-09",
    category: "排序",
    hypothesis: "配列字段识别错误，104 键商品被当成 87 键召回。",
    confidence: 78,
    status: "proposed",
    proposedBy: "agent",
    ageHours: 8,
  },
];

const CURRENT_ATTRIBUTION: Record<string, string> = {
  "demo-case-01": "demo-attr-01",
  "demo-case-02": "demo-attr-02",
  "demo-case-05": "demo-attr-04",
  "demo-case-06": "demo-attr-05",
  "demo-case-07": "demo-attr-06",
  "demo-case-08": "demo-attr-07",
  "demo-case-11": "demo-attr-08",
  "demo-case-12": "demo-attr-09",
};

const TRANSITION_CHAINS: Record<CaseStatus, CaseStatus[]> = {
  new: [],
  triaged: ["triaged"],
  attributed: ["triaged", "attributed"],
  fixing: ["triaged", "attributed", "fixing"],
  verified: ["triaged", "attributed", "fixing", "verified"],
  closed: ["triaged", "attributed", "fixing", "verified", "closed"],
  reopened: [
    "triaged",
    "attributed",
    "fixing",
    "verified",
    "closed",
    "reopened",
  ],
};

interface PlannedTransition {
  from: CaseStatus | null;
  to: CaseStatus;
  at: Date;
  reason: string;
}

/**
 * One clock per case. Transitions run at +2h, +3h, ... from creation; #1's
 * reopen is recent so its recurrence hit can precede it.
 */
function transitionPlan(spec: DemoCaseSpec): PlannedTransition[] {
  const base = caseBaseTime(spec);
  const now = Date.now();
  const chain = [...TRANSITION_CHAINS[spec.status]];

  const plan: PlannedTransition[] = [];
  let from: CaseStatus | null = "new";
  let offset = 2;
  for (const to of chain) {
    const at = addHours(base, offset);
    plan.push({ from, to, at, reason: `demo ${from ?? "created"} -> ${to}` });
    from = to;
    offset += 1;
  }

  if (spec.id === "demo-case-01") {
    const reopened = plan.find((transition) => transition.to === "reopened");
    if (reopened !== undefined) {
      reopened.at = new Date(now - 2 * 3_600_000);
    }
  }
  return plan;
}

function normalize(products: DemoProduct[]): NormalizedItem[] {
  return products.map((product, index) => ({
    item_id: product.id,
    title: product.title,
    category: product.category,
    imageUrl: product.image_url,
    price: product.price,
    attrs: null,
    rank: index + 1,
  }));
}

function diffSummary(
  before: NormalizedItem[],
  after: NormalizedItem[],
): {
  added: string[];
  removed: string[];
  rankChanged: { item_id: string; from: number; to: number }[];
  total: { before: number; after: number };
} {
  const beforeIds = new Set(before.map((item) => item.item_id));
  const afterIds = new Set(after.map((item) => item.item_id));
  const beforeRanks = new Map(before.map((item) => [item.item_id, item.rank]));
  const rankChanged: { item_id: string; from: number; to: number }[] = [];
  for (const item of after) {
    const from = beforeRanks.get(item.item_id);
    if (from !== undefined && from !== item.rank) {
      rankChanged.push({ item_id: item.item_id, from, to: item.rank });
    }
  }
  return {
    added: [...afterIds].filter((id) => !beforeIds.has(id)),
    removed: [...beforeIds].filter((id) => !afterIds.has(id)),
    rankChanged,
    total: { before: before.length, after: after.length },
  };
}

function caseBaseTime(spec: DemoCaseSpec): Date {
  const hours = Math.max(spec.ageDays * 24, 6);
  return new Date(Date.now() - hours * 3_600_000);
}

function actorFor(spec: DemoCaseSpec): {
  actorType: "user" | "token" | "system";
  actorId: string | null;
} {
  switch (spec.source) {
    case "manual":
      return { actorType: "user", actorId: DEMO_MEMBER_USER_ID };
    case "feedback":
    case "csv_import":
    case "queryjudge":
      return { actorType: "token", actorId: `demo-${spec.source}-token` };
    case "online_signal":
      return { actorType: "system", actorId: null };
  }
}

function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 3_600_000);
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size));
  }
  return out;
}

async function runBatches(
  db: Database,
  builders: StatementBuilder[],
): Promise<void> {
  for (const batch of chunk(builders, 50)) {
    await db.unitOfWork((tx) => batch.map((build) => build(tx)));
  }
}

function snapshotPlan(spec: DemoCaseSpec): {
  items: NormalizedItem[];
  trigger: SnapshotTrigger;
  at?: Date;
}[] {
  const first = demoResultsFor(spec.query);
  switch (spec.id) {
    case "demo-case-01":
      return [
        { items: [], trigger: "ingest" },
        { items: normalize(demoResultsFor("无线蓝牙耳机")), trigger: "manual" },
        {
          items: normalize(demoResultsFor("无线蓝牙耳机")),
          trigger: "ingest",
          at: new Date(Date.now() - 2 * 3_600_000 - 30 * 60_000),
        },
      ];
    case "demo-case-02":
      return [
        { items: normalize(first.slice(0, 4)), trigger: "enrichment" },
        { items: normalize(demoResultsFor("女士羊毛大衣")), trigger: "manual" },
      ];
    case "demo-case-03":
      return [
        {
          items: normalize([...first, ...demoResultsFor("未知词")]).slice(0, 8),
          trigger: "enrichment",
        },
        { items: normalize(first), trigger: "manual" },
      ];
    case "demo-case-05":
      return [
        { items: normalize(first), trigger: "ingest" },
        { items: normalize([...first].reverse()), trigger: "ingest" },
      ];
    case "demo-case-06":
      return [
        { items: normalize(first.slice(0, 4)), trigger: "enrichment" },
        { items: normalize(demoResultsFor("空调 1.5匹")), trigger: "manual" },
      ];
    case "demo-case-07":
      return [
        { items: normalize(first), trigger: "ingest" },
        {
          items: normalize([...first.slice(2), ...first.slice(0, 2)]),
          trigger: "ingest",
        },
      ];
    case "demo-case-11":
      return [
        { items: normalize(first), trigger: "enrichment" },
        { items: normalize(first.slice(0, 4)), trigger: "ingest" },
      ];
    case "demo-case-12":
      return [
        { items: normalize(first.slice(0, 4)), trigger: "enrichment" },
        { items: normalize(demoResultsFor("咖啡豆 1kg")), trigger: "manual" },
      ];
    default:
      return [{ items: normalize(first), trigger: "enrichment" }];
  }
}

/**
 * Seeds the 12-case narrative. Case-scoped tables are replaced on every run,
 * so the seed is idempotent; identity/config rows from seedDemoBase stay put.
 */
export async function seedDemoCases(
  db: Database,
  _deps: DemoSeedDeps,
): Promise<void> {
  const demoTenantCaseIds = db
    .select({ id: cases.id })
    .from(cases)
    .where(eq(cases.tenantId, DEMO_TENANT_ID));

  await db.unitOfWork((tx) => [
    tx.delete(attributionRuns).where(eq(attributionRuns.tenantId, DEMO_TENANT_ID)),
    tx.delete(attributions).where(inArray(attributions.caseId, demoTenantCaseIds)),
    tx.delete(caseEvents).where(inArray(caseEvents.caseId, demoTenantCaseIds)),
    tx.delete(snapshots).where(eq(snapshots.tenantId, DEMO_TENANT_ID)),
    tx.delete(cases).where(eq(cases.tenantId, DEMO_TENANT_ID)),
    tx.delete(problemClusters).where(
      eq(problemClusters.tenantId, DEMO_TENANT_ID),
    ),
  ]);

  const queryHashes = new Map(
    await Promise.all(
      DEMO_CASES.map(
        async (spec) => [spec.id, await computeQueryHash(spec.query)] as const,
      ),
    ),
  );

  const demoClusters = [
    {
      id: "demo-cluster-01",
      clusterKey: "ck_demo_recall_earphone",
      title: "核心词索引切换导致零结果与类目混召",
      status: "attributed" as const,
      signalBucket: "low_relevance" as const,
      rootCauseCategory: "recall" as const,
      rootCauseSummary: "核心词索引未回流，相关类目召回缺失。",
      confidence: 82,
      recommendation: "补齐核心词索引回流，并复核帐篷类目的过滤条件。",
      suggested: ["demo-cluster-03"],
      linkedRulesetVersion: null,
      affectedPv: 1240,
      caseCount: 2,
    },
    {
      id: "demo-cluster-02",
      clusterKey: "ck_demo_sort_attribute",
      title: "属性与排序权重导致规格错配",
      status: "fixing" as const,
      signalBucket: "low_relevance" as const,
      rootCauseCategory: "ranking" as const,
      rootCauseSummary: "容量与类目属性未参与排序，规格错配。",
      confidence: 74,
      recommendation: "将容量与规格属性纳入排序权重并回归验证。",
      suggested: [] as string[],
      linkedRulesetVersion: "rp-demo-v3",
      affectedPv: 860,
      caseCount: 2,
    },
    {
      id: "demo-cluster-03",
      clusterKey: "ck_demo_synonym_brand",
      title: "品牌英文缩写与中文型号未互通",
      status: "open" as const,
      signalBucket: "low_relevance" as const,
      rootCauseCategory: "synonym" as const,
      rootCauseSummary: "主词未扩展到中文型号，配件结果排到前面。",
      confidence: 86,
      recommendation: "为英文缩写与中文型号建立双向同义词扩展。",
      suggested: ["demo-cluster-01"],
      linkedRulesetVersion: null,
      affectedPv: 620,
      caseCount: 2,
    },
    {
      id: "demo-cluster-04",
      clusterKey: "ck_demo_pending_attr",
      title: "待运行 AI 归因的共性问题",
      status: "open" as const,
      signalBucket: "mixed" as const,
      rootCauseCategory: null,
      rootCauseSummary: null,
      confidence: null,
      recommendation: null,
      suggested: [] as string[],
      linkedRulesetVersion: null,
      affectedPv: 380,
      caseCount: 2,
    },
  ];
  const clusterMembers: Record<string, string> = {
    "demo-case-01": "demo-cluster-01",
    "demo-case-07": "demo-cluster-01",
    "demo-case-02": "demo-cluster-02",
    "demo-case-08": "demo-cluster-02",
    "demo-case-03": "demo-cluster-03",
    "demo-case-09": "demo-cluster-03",
    "demo-case-04": "demo-cluster-04",
    "demo-case-10": "demo-cluster-04",
  };

  const snapshotBuilders: StatementBuilder[] = [];
  const eventBuilders: StatementBuilder[] = [];
  const caseBuilders: StatementBuilder[] = [];
  const clusterBuilders: StatementBuilder[] = [];
  const attributionRunBuilders: StatementBuilder[] = [];

  const snapshotIdFor = (caseId: string, index: number) =>
    `demo-snap-${caseId.slice("demo-case-".length)}-${index + 1}`;

  const transitionPlans = new Map<string, PlannedTransition[]>();
  const attributionTimes = new Map<string, Date>();
  const latestByCase = new Map<string, Date>(
    DEMO_CASES.map((spec) => [spec.id, caseBaseTime(spec)]),
  );
  const touch = (caseId: string, at: Date) => {
    const current = latestByCase.get(caseId);
    if (current === undefined || at.getTime() > current.getTime()) {
      latestByCase.set(caseId, at);
    }
  };

  for (const spec of DEMO_CASES) {
    const base = caseBaseTime(spec);
    const actor = actorFor(spec);
    const plans = snapshotPlan(spec);
    const transitions = transitionPlan(spec);
    transitionPlans.set(spec.id, transitions);
    const planSnapshots: {
      id: string;
      items: NormalizedItem[];
      trigger: SnapshotTrigger;
      at: Date;
    }[] = [];

    plans.forEach((plan, index) => {
      const at = plan.at ?? addHours(base, index === 0 ? 1 : 5);
      const id = snapshotIdFor(spec.id, index);
      const before = index === 0 ? [] : plans[index - 1].items;
      const summary =
        index === 0 ? null : diffSummary(before, plan.items);
      planSnapshots.push({ id, items: plan.items, trigger: plan.trigger, at });
      touch(spec.id, at);
      touch(spec.id, addMinutes(at, 5));
      snapshotBuilders.push((tx) =>
        tx.insert(snapshots).values({
          id,
          tenantId: DEMO_TENANT_ID,
          caseId: spec.id,
          connectorId: DEMO_CONNECTOR_ID,
          query: spec.query,
          items: JSON.stringify(plan.items),
          rawJson: JSON.stringify({ data: plan.items }),
          truncated: false,
          diffSummary: summary === null ? null : JSON.stringify(summary),
          trigger: plan.trigger,
          createdAt: at,
        }),
      );
    });

    eventBuilders.push((tx) =>
      tx.insert(caseEvents).values({
        id: `demo-evt-${spec.id}-created`,
        caseId: spec.id,
        ...actor,
        kind: "transition",
        fromStatus: null,
        toStatus: "new",
        payload: JSON.stringify({ reason: "created", source: spec.source }),
        createdAt: base,
      }),
    );
    touch(spec.id, base);
    const evidenceAt = addMinutes(base, 30);
    eventBuilders.push((tx) =>
      tx.insert(caseEvents).values({
        id: `demo-evt-${spec.id}-evidence`,
        caseId: spec.id,
        ...actor,
        kind: "evidence",
        fromStatus: null,
        toStatus: null,
        payload: JSON.stringify({
          source: spec.source,
          title: spec.title,
          description: spec.description,
        }),
        createdAt: evidenceAt,
      }),
    );
    touch(spec.id, evidenceAt);

    transitions.forEach((transition, index) => {
      eventBuilders.push((tx) =>
        tx.insert(caseEvents).values({
          id: `demo-evt-${spec.id}-to-${index + 1}-${transition.to}`,
          caseId: spec.id,
          ...actor,
          kind: "transition",
          fromStatus: transition.from,
          toStatus: transition.to,
          payload: JSON.stringify({ reason: transition.reason }),
          createdAt: transition.at,
        }),
      );
      touch(spec.id, transition.at);
    });

    for (const [index, snapshot] of planSnapshots.entries()) {
      eventBuilders.push((tx) =>
        tx.insert(caseEvents).values({
          id: `demo-evt-${spec.id}-snap-${index + 1}`,
          caseId: spec.id,
          ...actor,
          kind: "snapshot",
          fromStatus: null,
          toStatus: null,
          payload: JSON.stringify({
            snapshotId: snapshot.id,
            trigger: snapshot.trigger,
            itemCount: snapshot.items.length,
          }),
          createdAt: addMinutes(snapshot.at, 5),
        }),
      );
    }

  }

  for (const attr of ATTRIBUTIONS) {
    const plan = transitionPlans.get(attr.caseId) ?? [];
    const triagedAt = plan.find((transition) => transition.to === "triaged")?.at;
    const attributedAt = plan.find(
      (transition) => transition.to === "attributed",
    )?.at;
    const at =
      attr.status === "confirmed"
        ? addMinutes(attributedAt ?? triagedAt ?? caseBaseTime(
            DEMO_CASES.find((spec) => spec.id === attr.caseId)!,
          ), -15)
        : addMinutes(
            triagedAt ?? caseBaseTime(
              DEMO_CASES.find((spec) => spec.id === attr.caseId)!,
            ),
            30,
          );
    attributionTimes.set(attr.id, at);
    eventBuilders.push((tx) =>
      tx.insert(caseEvents).values({
        id: `demo-evt-${attr.id}`,
        caseId: attr.caseId,
        actorType: "system",
        actorId: null,
        kind: "attribution",
        fromStatus: null,
        toStatus: null,
        payload: JSON.stringify({
          attributionId: attr.id,
          category: attr.category,
          status: attr.status,
          hypothesis: attr.hypothesis,
        }),
        createdAt: at,
      }),
    );
    touch(attr.caseId, at);
  }

  const attributionRunSpecs = [
    { id: "demo-arun-01", caseId: "demo-case-01", status: "completed" as const, attr: "demo-attr-01", ageHours: 250 },
    { id: "demo-arun-02", caseId: "demo-case-03", status: "completed" as const, attr: "demo-attr-10", ageHours: 20 },
    { id: "demo-arun-03", caseId: "demo-case-07", status: "completed" as const, attr: "demo-attr-06", ageHours: 130 },
    { id: "demo-arun-04", caseId: "demo-case-11", status: "failed" as const, attr: null, ageHours: 150 },
  ];
  for (const run of attributionRunSpecs) {
    const plan = transitionPlans.get(run.caseId) ?? [];
    const triagedAt = plan.find((transition) => transition.to === "triaged")?.at;
    const attrAt = run.attr === null ? undefined : attributionTimes.get(run.attr);
    const startedAt = addMinutes(
      attrAt ?? triagedAt ?? caseBaseTime(
        DEMO_CASES.find((spec) => spec.id === run.caseId)!,
      ),
      -3,
    );
    const finishedAt = addMinutes(startedAt, 3);
    touch(run.caseId, finishedAt);
    attributionRunBuilders.push((tx) =>
      tx.insert(attributionRuns).values({
        id: run.id,
        tenantId: DEMO_TENANT_ID,
        caseId: run.caseId,
        playbookId: DEMO_PLAYBOOK_ID,
        status: run.status,
        steps: JSON.stringify([
          { type: "latest_snapshot", status: "completed" },
          { type: "snapshot_diff", status: "completed" },
          { type: "query_features", status: "completed" },
          { type: "case_history", status: "completed" },
          { type: "llm_hypothesis", status: run.status === "failed" ? "failed" : "completed" },
        ]),
        llmError: run.status === "failed" ? "llm_call_failed" : null,
        attributionId: run.attr,
        startedAt,
        finishedAt,
        createdAt: startedAt,
      }),
    );
  }

  const lastTransitionAt = (caseId: string, to: CaseStatus): Date | undefined => {
    const plan = transitionPlans.get(caseId) ?? [];
    return [...plan].reverse().find((transition) => transition.to === to)?.at;
  };

  // A few human notes make the hero timelines feel lived-in; each sits after
  // the event it talks about.
  const notes = [
    {
      caseId: "demo-case-02",
      text: "已联系类目运营补充羊毛大衣的类目白名单。",
      at: addHours(
        lastTransitionAt("demo-case-02", "attributed") ??
          caseBaseTime(DEMO_CASES[1]),
        1,
      ),
    },
    {
      caseId: "demo-case-05",
      text: "修复已上线，等待明天巡检回归确认。",
      at: addHours(
        lastTransitionAt("demo-case-05", "verified") ??
          caseBaseTime(DEMO_CASES[4]),
        2,
      ),
    },
    {
      caseId: "demo-case-07",
      text: "回归失败，已退回修复；正在排查类目混召。",
      at: addMinutes(
        lastTransitionAt("demo-case-07", "fixing") ??
          caseBaseTime(DEMO_CASES[6]),
        30,
      ),
    },
    {
      caseId: "demo-case-11",
      text: "尺码归一化脚本已提交，等待重新抓取快照。",
      at: addMinutes(
        lastTransitionAt("demo-case-11", "fixing") ??
          caseBaseTime(DEMO_CASES[10]),
        30,
      ),
    },
  ];
  notes.forEach((note, index) => {
    eventBuilders.push((tx) =>
      tx.insert(caseEvents).values({
        id: `demo-note-${index + 1}`,
        caseId: note.caseId,
        actorType: "user",
        actorId: DEMO_ADMIN_USER_ID,
        kind: "note",
        fromStatus: null,
        toStatus: null,
        payload: JSON.stringify({ text: note.text }),
        createdAt: note.at,
      }),
    );
    touch(note.caseId, note.at);
  });

  for (const spec of DEMO_CASES) {
    const base = caseBaseTime(spec);
    const current = CURRENT_ATTRIBUTION[spec.id];
    caseBuilders.push((tx) =>
      tx.insert(cases).values({
        id: spec.id,
        tenantId: DEMO_TENANT_ID,
        query: spec.query,
        queryHash: queryHashes.get(spec.id) ?? "",
        title: spec.title,
        description: spec.description,
        source: spec.source,
        status: spec.status,
        severity: spec.severity,
        clusterId: clusterMembers[spec.id] ?? null,
        assigneeId:
          spec.status === "fixing" || spec.status === "verified"
            ? DEMO_MEMBER_USER_ID
            : null,
        currentAttributionId: current ?? null,
        variantId: spec.variantId ?? null,
        variantKey: spec.variantKey ?? null,
        recurrenceCount: spec.recurrenceCount ?? 0,
        createdAt: base,
        updatedAt: latestByCase.get(spec.id) ?? base,
      }),
    );
  }

  for (const cluster of demoClusters) {
    clusterBuilders.push((tx) =>
      tx.insert(problemClusters).values({
        id: cluster.id,
        tenantId: DEMO_TENANT_ID,
        clusterKey: cluster.clusterKey,
        title: cluster.title,
        status: cluster.status,
        signalBucket: cluster.signalBucket,
        rootCauseCategory: cluster.rootCauseCategory,
        rootCauseSummary: cluster.rootCauseSummary,
        confidence: cluster.confidence,
        recommendation: cluster.recommendation,
        suggestedMergeClusterIdsJson:
          cluster.suggested.length === 0
            ? null
            : JSON.stringify(cluster.suggested),
        linkedRulesetVersion: cluster.linkedRulesetVersion,
        affectedPv: cluster.affectedPv,
        caseCount: cluster.caseCount,
        createdAt: new Date(Date.now() - 6 * 24 * 3_600_000),
        updatedAt: new Date(Date.now() - 3_600_000),
      }),
    );
  }

  await runBatches(db, clusterBuilders);
  await runBatches(db, caseBuilders);
  await runBatches(db, eventBuilders);
  await runBatches(
    db,
    ATTRIBUTIONS.map(
      (attr) =>
        (tx: DrizzleDb) =>
          tx.insert(attributions).values({
            id: attr.id,
            caseId: attr.caseId,
            category: attr.category,
            hypothesis: attr.hypothesis,
            confidence: attr.confidence,
            evidence: JSON.stringify([
              "latest_snapshot",
              "snapshot_diff",
              "query_features",
              "llm_hypothesis",
            ]),
            status: attr.status,
            proposedBy: attr.proposedBy,
            createdAt: attributionTimes.get(attr.id) ?? new Date(),
          }),
    ),
  );
  await runBatches(db, snapshotBuilders);
  await runBatches(db, attributionRunBuilders);
}
