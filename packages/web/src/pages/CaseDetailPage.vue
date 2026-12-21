<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute } from "vue-router";
import { apiAction } from "../api/actions";
import { ApiError, api } from "../api/client";
import { useAuthStore } from "../stores/auth";
import UiBadge from "../ui/UiBadge.vue";
import AppButton from "../ui/AppButton.vue";
import UiCard from "../ui/UiCard.vue";
import UiInput from "../ui/UiInput.vue";
import { hasEnrichmentSkip, isTransitionAllowed } from "../utils/cases";
import { isReadOnly } from "../utils/clusters";

type CaseStatus =
  | "new"
  | "triaged"
  | "attributed"
  | "fixing"
  | "verified"
  | "closed"
  | "reopened";
type CaseSeverity = "low" | "medium" | "high" | "critical";
type CaseSource =
  | "manual"
  | "queryjudge"
  | "online_signal"
  | "feedback"
  | "csv_import";
type CaseSignalType =
  | "zero_result"
  | "low_relevance"
  | "low_ctr"
  | "feedback"
  | "other";
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

interface CaseEventDto {
  id: string;
  actorType: "user" | "token" | "system";
  actorId: string | null;
  kind: "transition" | "attribution" | "evidence" | "snapshot" | "note";
  fromStatus: CaseStatus | null;
  toStatus: CaseStatus | null;
  payload: unknown;
  createdAt: string;
}

interface AttributionDto {
  id: string;
  category: string;
  hypothesis: string;
  confidence: number | null;
  evidence?: unknown;
  status: "proposed" | "confirmed" | "rejected";
  proposedBy: "human" | "agent";
  createdAt: string;
}

interface SnapshotDiff {
  added: string[];
  removed: string[];
  rankChanged: { item_id: string; from: number; to: number }[];
  total: { before: number; after: number };
}

interface SnapshotRow {
  id: string;
  connectorId: string;
  createdAt: string;
  trigger: "enrichment" | "manual" | "ingest";
  diffSummary: SnapshotDiff | null;
}

interface CaseDetail {
  id: string;
  query: string;
  title: string | null;
  description: string | null;
  source: CaseSource;
  status: CaseStatus;
  severity: CaseSeverity;
  signalType: CaseSignalType;
  assigneeId: string | null;
  clusterId: string | null;
  affectedPv: number;
  occurrenceCount: number;
  symptomTags: string[];
  reasons: string[];
  variantKey: string | null;
  experimentId: string | null;
  linkedRulesetVersion: string | null;
  linkedExperimentId: string | null;
  createdAt: string;
  updatedAt: string;
  events?: CaseEventDto[];
  currentAttribution?: AttributionDto;
  pendingAttribution?: AttributionDto;
  allowedTransitions?: CaseStatus[];
}

const route = useRoute();
const { t, locale } = useI18n();
const auth = useAuthStore();

const caseData = ref<CaseDetail | null>(null);
const loading = ref(false);
const errorKey = ref<string | null>(null);
const busy = ref<string | null>(null);
const noticeKey = ref<string | null>(null);
const attributionHistory = ref<AttributionDto[]>([]);
const snapshots = ref<SnapshotRow[]>([]);
const historyLoading = ref(false);
const snapshotLoading = ref(false);
const noConnector = ref(false);

const caseId = computed(() => String(route.params.id ?? ""));
const viewerOnly = computed(() => isReadOnly(auth.role));
const canMutate = ref(true);
const readOnly = computed(() => viewerOnly.value || !canMutate.value);
const transitions = computed(() => caseData.value?.allowedTransitions ?? []);
const enrichmentSkipped = computed(() =>
  hasEnrichmentSkip(caseData.value?.events ?? []),
);

const assigneeInput = ref("");
const clusterInput = ref("");
const linkageOpen = ref(false);
const linkageError = ref<string | null>(null);
const linkageForm = reactive({ rulesetVersion: "", experimentId: "" });

const statusTone: Record<CaseStatus, Tone> = {
  new: "accent",
  triaged: "warning",
  attributed: "warning",
  fixing: "accent",
  verified: "success",
  closed: "success",
  reopened: "danger",
};

const severityTone: Record<CaseSeverity, Tone> = {
  low: "neutral",
  medium: "accent",
  high: "warning",
  critical: "danger",
};

const KNOWN_ERRORS = new Set([
  "forbidden",
  "not_found",
  "invalid_params",
  "invalid_assignee",
  "invalid_transition",
  "payload_mismatch",
]);

function errorKeyFor(error: unknown): string {
  if (error instanceof ApiError && KNOWN_ERRORS.has(error.code)) {
    return `page.caseDetail.errors.${error.code}`;
  }
  return "page.caseDetail.errors.generic";
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function payloadObject(payload: unknown): Record<string, unknown> {
  return payload !== null && typeof payload === "object"
    ? (payload as Record<string, unknown>)
    : {};
}

function eventSummary(event: CaseEventDto): string {
  if (event.kind === "transition") {
    return event.toStatus
      ? t(`case.status.${event.toStatus}`)
      : t("page.caseDetail.timeline.kinds.transition");
  }
  const payload = payloadObject(event.payload);
  if (event.kind === "attribution") {
    return typeof payload.hypothesis === "string"
      ? payload.hypothesis
      : t("page.caseDetail.timeline.unknownCategory");
  }
  const text = payload.text ?? payload.reason ?? payload.description;
  return typeof text === "string"
    ? text
    : t(`page.caseDetail.timeline.kinds.${event.kind}`);
}

async function load(): Promise<void> {
  if (caseId.value === "") return;
  loading.value = true;
  errorKey.value = null;
  try {
    caseData.value = await apiAction<CaseDetail>("case.get", { id: caseId.value });
    canMutate.value = true;
    assigneeInput.value = caseData.value.assigneeId ?? "";
    clusterInput.value = caseData.value.clusterId ?? "";
    await Promise.all([loadAttributionHistory(), loadSnapshots()]);
  } catch (error) {
    if (error instanceof ApiError && error.code === "forbidden") {
      errorKey.value = "page.caseDetail.errors.forbidden";
      canMutate.value = false;
    } else if (error instanceof ApiError && error.code === "not_found") {
      errorKey.value = "page.caseDetail.errors.notFound";
    } else {
      errorKey.value = "page.caseDetail.errors.generic";
    }
  } finally {
    loading.value = false;
  }
}

function evidenceRefs(attribution: AttributionDto): string[] {
  const evidence = attribution.evidence;
  if (evidence !== null && typeof evidence === "object") {
    const refs = (evidence as { refs?: unknown }).refs;
    if (Array.isArray(refs)) {
      return refs.filter((ref): ref is string => typeof ref === "string");
    }
  }
  return [];
}

const historyComparison = computed(() => {
  const [latest, previous] = attributionHistory.value;
  if (latest === undefined) return null;
  if (previous === undefined) {
    return { latest, previous: null, changed: [] as string[] };
  }
  const changed: string[] = [];
  if (latest.category !== previous.category) changed.push("category");
  if (latest.confidence !== previous.confidence) changed.push("confidence");
  if (latest.hypothesis !== previous.hypothesis) changed.push("hypothesis");
  if (
    evidenceRefs(latest).join("|") !== evidenceRefs(previous).join("|")
  ) {
    changed.push("evidence");
  }
  return { latest, previous, changed };
});

const snapshotComparison = computed(() => {
  const [latest, previous] = snapshots.value;
  if (latest === undefined) return null;
  if (previous === undefined) {
    return { latest, previous: null, diff: latest.diffSummary };
  }
  return { latest, previous, diff: latest.diffSummary };
});

async function loadAttributionHistory(): Promise<void> {
  historyLoading.value = true;
  try {
    attributionHistory.value = await apiAction<AttributionDto[]>(
      "attribution.list",
      { caseId: caseId.value },
    );
  } catch {
    attributionHistory.value = [];
  } finally {
    historyLoading.value = false;
  }
}

async function loadSnapshots(): Promise<void> {
  snapshotLoading.value = true;
  noConnector.value = false;
  try {
    const result = await apiAction<{ rows: SnapshotRow[] }>("snapshot.list", {
      caseId: caseId.value,
    });
    snapshots.value = result.rows;
  } catch (error) {
    snapshots.value = [];
    noConnector.value =
      error instanceof ApiError && error.code === "not_found";
  } finally {
    snapshotLoading.value = false;
  }
}

async function runAiAttribution(): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  if (caseData.value.status !== "triaged") return;
  busy.value = "attribution-run";
  noticeKey.value = null;
  try {
    const result = await apiAction<{ enqueued: boolean }>("attribution.run", {
      caseId: caseId.value,
    });
    noticeKey.value = result.enqueued
      ? "page.caseDetail.notices.attributionRunEnqueued"
      : "page.caseDetail.notices.attributionRunNotEnqueued";
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

async function confirmAttribution(): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  busy.value = "attribution";
  try {
    await apiAction("attribution.confirm", { caseId: caseId.value });
    noticeKey.value = "page.caseDetail.notices.attributionConfirmed";
    await load();
    await loadAttributionHistory();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

async function rejectAttribution(): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  const reason =
    window.prompt(t("page.caseDetail.attribution.rejectReasonPlaceholder")) ??
    "";
  if (reason.trim() === "") return;
  busy.value = "attribution";
  try {
    await apiAction("attribution.reject", {
      caseId: caseId.value,
      reason: reason.trim(),
    });
    noticeKey.value = "page.caseDetail.notices.attributionRejected";
    await load();
    await loadAttributionHistory();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

function patchCase(patch: Record<string, unknown>): Promise<CaseDetail> {
  return api<CaseDetail>(`/api/cases/${encodeURIComponent(caseId.value)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

async function transitionTo(to: CaseStatus): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  if (!isTransitionAllowed(caseData.value.allowedTransitions, to)) return;
  busy.value = to;
  noticeKey.value = null;
  try {
    await apiAction<CaseDetail>("case.transition", {
      id: caseData.value.id,
      to,
    });
    await load();
    noticeKey.value = "page.caseDetail.notices.transition";
  } catch (error) {
    errorKey.value =
      error instanceof ApiError && error.code === "invalid_transition"
        ? "page.caseDetail.errors.invalid_transition"
        : "page.caseDetail.errors.generic";
  } finally {
    busy.value = null;
  }
}

async function saveAssignee(): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  busy.value = "assignee";
  try {
    await patchCase({ assignee_id: assigneeInput.value.trim() || null });
    noticeKey.value = "page.caseDetail.notices.assignee";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

async function saveCluster(): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  busy.value = "cluster";
  try {
    await patchCase({ cluster_id: clusterInput.value.trim() || null });
    noticeKey.value = "page.caseDetail.notices.cluster";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

function openLinkage(): void {
  if (caseData.value === null) return;
  linkageError.value = null;
  linkageForm.rulesetVersion = caseData.value.linkedRulesetVersion ?? "";
  linkageForm.experimentId = caseData.value.linkedExperimentId ?? "";
  linkageOpen.value = true;
}

function closeLinkage(): void {
  if (busy.value === "linkage") return;
  linkageOpen.value = false;
}

async function saveLinkage(): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
  const version = linkageForm.rulesetVersion.trim();
  if (version !== "" && !/^rp-[a-z0-9-]+-v\d+$/u.test(version)) {
    linkageError.value = "page.caseDetail.linkage.invalidVersion";
    return;
  }
  busy.value = "linkage";
  linkageError.value = null;
  try {
    await patchCase({
      linked_ruleset_version: version === "" ? null : version,
      linked_experiment_id: linkageForm.experimentId.trim() || null,
    });
    linkageOpen.value = false;
    noticeKey.value = "page.caseDetail.notices.linkage";
    await load();
  } catch (error) {
    linkageError.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

onMounted(load);
</script>

<template>
  <section class="case-detail">
    <header class="case-detail__header">
      <div>
        <RouterLink class="case-detail__back" :to="{ name: 'cases' }">
          {{ t("page.caseDetail.back") }}
        </RouterLink>
        <h1 class="case-detail__title">
          {{ caseData?.title ?? caseData?.query ?? t("page.caseDetail.title") }}
        </h1>
        <p v-if="caseData" class="case-detail__query">{{ caseData.query }}</p>
      </div>
      <div v-if="caseData" class="case-detail__badges">
        <UiBadge :tone="statusTone[caseData.status]">
          {{ t(`case.status.${caseData.status}`) }}
        </UiBadge>
        <UiBadge :tone="severityTone[caseData.severity]">
          {{ t(`case.severity.${caseData.severity}`) }}
        </UiBadge>
        <UiBadge tone="neutral">{{ t(`case.source.${caseData.source}`) }}</UiBadge>
        <UiBadge tone="neutral">{{ t(`case.signalType.${caseData.signalType}`) }}</UiBadge>
        <button
          v-if="caseData.linkedRulesetVersion"
          type="button"
          class="linkage-badge"
          :disabled="readOnly"
          @click="openLinkage"
        >
          {{ t("page.caseDetail.linkage.ruleset") }}：{{ caseData.linkedRulesetVersion }}
        </button>
        <button
          v-if="caseData.linkedExperimentId"
          type="button"
          class="linkage-badge"
          :disabled="readOnly"
          @click="openLinkage"
        >
          {{ t("page.caseDetail.linkage.experiment") }}：{{ caseData.linkedExperimentId }}
        </button>
      </div>
    </header>

    <p v-if="readOnly" class="case-detail__hint">
      {{ t("page.caseDetail.readOnlyHint") }}
    </p>
    <p v-if="loading && caseData === null" class="case-detail__hint">
      {{ t("page.caseDetail.loading") }}
    </p>
    <p v-if="errorKey" class="page-alert" role="alert">{{ t(errorKey) }}</p>
    <p v-if="noticeKey" class="page-alert" role="status">{{ t(noticeKey) }}</p>
    <p v-if="enrichmentSkipped" class="page-notice" role="status">
      {{ t("page.caseDetail.enrichmentSkipped") }}
    </p>

    <template v-if="caseData">
      <UiCard>
        <dl class="case-detail__meta">
          <div>
            <dt>{{ t("page.caseDetail.header.source") }}</dt>
            <dd>{{ t(`case.source.${caseData.source}`) }}</dd>
          </div>
          <div>
            <dt>{{ t("page.caseDetail.header.affectedPv") }}</dt>
            <dd class="mono">{{ caseData.affectedPv }}</dd>
          </div>
          <div>
            <dt>{{ t("page.caseDetail.header.occurrence") }}</dt>
            <dd class="mono">{{ caseData.occurrenceCount }}</dd>
          </div>
          <div>
            <dt>{{ t("page.caseDetail.header.createdAt") }}</dt>
            <dd>{{ formatDate(caseData.createdAt) }}</dd>
          </div>
          <div>
            <dt>{{ t("page.caseDetail.header.updatedAt") }}</dt>
            <dd>{{ formatDate(caseData.updatedAt) }}</dd>
          </div>
        </dl>
        <p v-if="caseData.description" class="case-detail__description">
          {{ caseData.description }}
        </p>
        <ul v-if="caseData.symptomTags.length > 0" class="case-detail__tags">
          <li v-for="tag in caseData.symptomTags" :key="tag">
            <UiBadge tone="neutral">{{ tag }}</UiBadge>
          </li>
        </ul>
        <ul v-if="caseData.reasons.length > 0" class="case-detail__reasons">
          <li v-for="reason in caseData.reasons" :key="reason">{{ reason }}</li>
        </ul>
      </UiCard>

      <div class="case-detail__grid">
        <UiCard :title="t('page.caseDetail.sections.ownership')">
          <div class="field">
            <label for="case-assignee">{{ t("page.caseDetail.header.assignee") }}</label>
            <div class="inline-field">
              <UiInput
                id="case-assignee"
                v-model="assigneeInput"
                :placeholder="t('page.caseDetail.assignee.placeholder')"
                :disabled="readOnly || busy !== null"
              />
              <AppButton
                v-if="!readOnly"
                variant="secondary"
                :disabled="busy !== null"
                @click="saveAssignee"
              >
                {{ t("page.caseDetail.save") }}
              </AppButton>
            </div>
          </div>
          <div class="field">
            <label for="case-cluster">{{ t("page.caseDetail.header.cluster") }}</label>
            <div class="inline-field">
              <UiInput
                id="case-cluster"
                v-model="clusterInput"
                :placeholder="t('page.caseDetail.cluster.placeholder')"
                :disabled="readOnly || busy !== null"
              />
              <AppButton
                v-if="!readOnly"
                variant="secondary"
                :disabled="busy !== null"
                @click="saveCluster"
              >
                {{ t("page.caseDetail.save") }}
              </AppButton>
            </div>
          </div>
          <p v-if="caseData.clusterId" class="case-detail__hint">
            <RouterLink
              class="cluster-link"
              :to="{ name: 'cluster-detail', params: { id: caseData.clusterId } }"
            >
              {{ t("page.caseDetail.cluster.open", { id: caseData.clusterId }) }}
            </RouterLink>
          </p>
          <p v-else class="case-detail__hint">
            {{ t("page.caseDetail.cluster.unassigned") }}
          </p>
          <AppButton v-if="!readOnly" variant="secondary" @click="openLinkage">
            {{ t("page.caseDetail.linkage.bind") }}
          </AppButton>
        </UiCard>

        <UiCard :title="t('page.caseDetail.sections.transitions')">
          <p class="case-detail__hint">{{ t("page.caseDetail.transitions.hint") }}</p>
          <div v-if="transitions.length > 0" class="case-detail__actions">
            <AppButton
              v-for="to in transitions"
              :key="to"
              :disabled="readOnly || busy !== null"
              @click="transitionTo(to)"
            >
              {{
                busy === to
                  ? t("page.caseDetail.transitions.pending")
                  : t("page.caseDetail.transitions.button", {
                      status: t(`case.status.${to}`),
                    })
              }}
            </AppButton>
          </div>
          <p v-else class="case-detail__hint">
            {{ t("page.caseDetail.transitions.empty") }}
          </p>
        </UiCard>
      </div>

      <div class="case-detail__grid">
        <UiCard :title="t('page.caseDetail.sections.attribution')">
          <template v-if="caseData.currentAttribution">
            <p class="case-detail__attribution">
              <strong>{{ caseData.currentAttribution.category }}</strong>
              {{ caseData.currentAttribution.hypothesis }}
            </p>
            <p
              v-if="caseData.currentAttribution.confidence !== null"
              class="case-detail__hint"
            >
              {{
                t("page.caseDetail.attribution.confidence", {
                  value: caseData.currentAttribution.confidence,
                })
              }}
            </p>
          </template>
          <p v-else class="case-detail__hint">
            {{ t("page.caseDetail.attribution.noCurrent") }}
          </p>
          <template v-if="caseData.pendingAttribution">
            <h3>{{ t("page.caseDetail.attribution.pending") }}</h3>
            <p class="case-detail__attribution">
              <strong>{{ caseData.pendingAttribution.category }}</strong>
              {{ caseData.pendingAttribution.hypothesis }}
            </p>
            <div v-if="!readOnly" class="case-detail__actions">
              <AppButton
                :disabled="busy !== null"
                @click="confirmAttribution"
              >
                {{ t("page.caseDetail.attribution.confirm") }}
              </AppButton>
              <AppButton
                variant="danger"
                :disabled="busy !== null"
                @click="rejectAttribution"
              >
                {{ t("page.caseDetail.attribution.reject") }}
              </AppButton>
            </div>
          </template>

          <div v-if="!readOnly" class="ai-run">
            <AppButton
              :disabled="caseData.status !== 'triaged' || busy !== null"
              :title="
                caseData.status !== 'triaged'
                  ? t('page.caseDetail.attribution.runNeedsTriaged')
                  : undefined
              "
              @click="runAiAttribution"
            >
              {{
                busy === "attribution-run"
                  ? t("page.caseDetail.attribution.running")
                  : t("page.caseDetail.attribution.run")
              }}
            </AppButton>
            <p v-if="caseData.status !== 'triaged'" class="case-detail__hint">
              {{ t("page.caseDetail.attribution.runNeedsTriaged") }}
            </p>
          </div>

          <section class="compare">
            <h3>{{ t("page.caseDetail.compare.title") }}</h3>
            <p v-if="historyLoading" class="case-detail__hint">
              {{ t("page.caseDetail.attribution.historyLoading") }}
            </p>
            <p v-else-if="historyComparison === null" class="case-detail__hint">
              {{ t("page.caseDetail.attribution.historyEmpty") }}
            </p>
            <template v-else>
              <p
                v-if="historyComparison.previous === null"
                class="case-detail__hint"
              >
                {{ t("page.caseDetail.compare.firstAttribution") }}
              </p>
              <div v-else class="compare__grid">
                <div class="compare__col">
                  <p class="compare__label">
                    {{ t("page.caseDetail.compare.previous") }}
                  </p>
                  <p>{{ historyComparison.previous.category }}</p>
                  <p>{{ historyComparison.previous.hypothesis }}</p>
                  <p class="case-detail__hint">
                    {{
                      historyComparison.previous.confidence === null
                        ? t("page.caseDetail.attribution.noConfidence")
                        : t("page.caseDetail.attribution.confidence", {
                            value: historyComparison.previous.confidence,
                          })
                    }}
                  </p>
                </div>
                <div class="compare__col">
                  <p class="compare__label">
                    {{ t("page.caseDetail.compare.latest") }}
                  </p>
                  <p :class="{ 'compare__changed': historyComparison.changed.includes('category') }">
                    {{ historyComparison.latest.category }}
                  </p>
                  <p :class="{ 'compare__changed': historyComparison.changed.includes('hypothesis') }">
                    {{ historyComparison.latest.hypothesis }}
                  </p>
                  <p
                    class="case-detail__hint"
                    :class="{ 'compare__changed': historyComparison.changed.includes('confidence') }"
                  >
                    {{
                      historyComparison.latest.confidence === null
                        ? t("page.caseDetail.attribution.noConfidence")
                        : t("page.caseDetail.attribution.confidence", {
                            value: historyComparison.latest.confidence,
                          })
                    }}
                  </p>
                </div>
              </div>
              <p class="case-detail__hint">
                {{ t("page.caseDetail.compare.evidence") }}:
                {{ evidenceRefs(historyComparison.latest).join("、") || "—" }}
              </p>
            </template>
          </section>
        </UiCard>

        <UiCard :title="t('page.caseDetail.sections.clusterEvidence')">
          <template v-if="caseData.clusterId">
            <p class="case-detail__hint">
              {{ t("page.caseDetail.cluster.evidence") }}
            </p>
            <RouterLink
              class="cluster-link"
              :to="{ name: 'cluster-detail', params: { id: caseData.clusterId } }"
            >
              {{ caseData.clusterId }}
            </RouterLink>
            <ul v-if="caseData.reasons.length > 0" class="case-detail__reasons">
              <li v-for="reason in caseData.reasons" :key="reason">{{ reason }}</li>
            </ul>
          </template>
          <p v-else class="case-detail__hint">
            {{ t("page.caseDetail.cluster.noEvidence") }}
          </p>
          <p v-if="caseData.experimentId || caseData.variantKey" class="case-detail__hint">
            {{ t("page.caseDetail.context.observed") }}:
            {{ caseData.experimentId ?? "—" }} / {{ caseData.variantKey ?? "—" }}
          </p>
        </UiCard>
      </div>

      <UiCard :title="t('page.caseDetail.compare.snapshots')">
        <p v-if="snapshotLoading" class="case-detail__hint">
          {{ t("page.caseDetail.snapshots.loading") }}
        </p>
        <p v-else-if="noConnector" class="case-detail__hint">
          {{ t("page.caseDetail.snapshots.noConnectors") }}
        </p>
        <p v-else-if="snapshotComparison === null" class="case-detail__hint">
          {{ t("page.caseDetail.compare.noSnapshot") }}
        </p>
        <template v-else>
          <p class="case-detail__hint">
            {{
              t("page.caseDetail.compare.snapshotMeta", {
                time: formatDate(snapshotComparison.latest.createdAt),
                trigger: t(
                  `page.caseDetail.snapshots.triggers.${snapshotComparison.latest.trigger}`,
                ),
              })
            }}
          </p>
          <p
            v-if="snapshotComparison.previous === null"
            class="case-detail__hint"
          >
            {{ t("page.caseDetail.compare.firstSnapshot") }}
          </p>
          <template v-else-if="snapshotComparison.diff">
            <div class="diff-summary">
              <p>
                {{ t("page.caseDetail.compare.total", {
                  before: snapshotComparison.diff.total.before,
                  after: snapshotComparison.diff.total.after,
                }) }}
              </p>
              <p>
                {{ t("page.caseDetail.diff.added") }}:
                {{ snapshotComparison.diff.added.length }}
                · {{ t("page.caseDetail.diff.removed") }}:
                {{ snapshotComparison.diff.removed.length }}
                · {{ t("page.caseDetail.diff.rankChanged") }}:
                {{ snapshotComparison.diff.rankChanged.length }}
              </p>
              <ul class="diff-list">
                <li v-for="item in snapshotComparison.diff.added.slice(0, 5)" :key="`a-${item}`">
                  + {{ item }}
                </li>
                <li v-for="item in snapshotComparison.diff.removed.slice(0, 5)" :key="`r-${item}`">
                  − {{ item }}
                </li>
                <li
                  v-for="item in snapshotComparison.diff.rankChanged.slice(0, 5)"
                  :key="`c-${item.item_id}`"
                >
                  {{ item.item_id }}: {{ item.from }} → {{ item.to }}
                </li>
              </ul>
            </div>
          </template>
          <p v-else class="case-detail__hint">
            {{ t("page.caseDetail.diff.none") }}
          </p>
        </template>
      </UiCard>

      <UiCard :title="t('page.caseDetail.sections.timeline')">
        <ul v-if="caseData.events && caseData.events.length > 0" class="timeline">
          <li v-for="event in caseData.events" :key="event.id" class="timeline__item">
            <UiBadge tone="neutral">
              {{ t(`page.caseDetail.timeline.kinds.${event.kind}`) }}
            </UiBadge>
            <span class="timeline__summary">{{ eventSummary(event) }}</span>
            <span class="timeline__meta">{{ formatDate(event.createdAt) }}</span>
          </li>
        </ul>
        <p v-else class="case-detail__hint">
          {{ t("page.caseDetail.timeline.empty") }}
        </p>
      </UiCard>
    </template>

    <Teleport to="body">
      <div v-if="linkageOpen" class="modal-backdrop" @click.self="closeLinkage">
        <div class="modal" role="dialog" aria-modal="true" :aria-label="t('page.caseDetail.linkage.title')">
          <header class="modal__header">
            <h2>{{ t("page.caseDetail.linkage.title") }}</h2>
            <AppButton variant="ghost" @click="closeLinkage">
              {{ t("page.caseDetail.close") }}
            </AppButton>
          </header>
          <p class="modal__subtitle">{{ t("page.caseDetail.linkage.subtitle") }}</p>
          <form class="modal__form" @submit.prevent="saveLinkage">
            <div class="field">
              <label for="case-ruleset-version">
                {{ t("page.caseDetail.linkage.ruleset") }}
              </label>
              <UiInput
                id="case-ruleset-version"
                v-model="linkageForm.rulesetVersion"
                placeholder="rp-main-v13"
                :disabled="busy !== null"
              />
            </div>
            <div class="field">
              <label for="case-experiment-id">
                {{ t("page.caseDetail.linkage.experiment") }}
              </label>
              <UiInput
                id="case-experiment-id"
                v-model="linkageForm.experimentId"
                placeholder="exp_101"
                :disabled="busy !== null"
              />
            </div>
            <p v-if="linkageError" class="page-alert" role="alert">
              {{ t(linkageError) }}
            </p>
            <footer class="modal__footer">
              <AppButton variant="secondary" :disabled="busy !== null" @click="closeLinkage">
                {{ t("page.caseDetail.cancel") }}
              </AppButton>
              <AppButton type="submit" :disabled="busy !== null">
                {{ t("page.caseDetail.save") }}
              </AppButton>
            </footer>
          </form>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.case-detail {
  display: grid;
  gap: 1rem;
}

.case-detail__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.case-detail__back {
  font-size: 0.85rem;
  color: var(--fg-muted);
  text-decoration: none;
}

.case-detail__title {
  margin: 0.25rem 0 0;
  font-size: 1.4rem;
}

.case-detail__query {
  margin: 0.25rem 0 0;
  color: var(--fg-muted);
}

.case-detail__badges,
.case-detail__actions,
.case-detail__tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.case-detail__tags {
  padding: 0;
  margin: 0.75rem 0 0;
  list-style: none;
}

.case-detail__reasons {
  margin: 0.5rem 0 0;
  padding-left: 1.1rem;
  color: var(--fg-muted);
  font-size: 0.85rem;
  line-height: 1.5;
}

.case-detail__grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
}

.case-detail__meta {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  margin: 0;
}

.case-detail__meta dt {
  font-size: 0.72rem;
  color: var(--fg-muted);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.case-detail__meta dd {
  margin: 0.2rem 0 0;
}

.case-detail__description {
  margin: 1rem 0 0;
}

.case-detail__hint {
  margin: 0.5rem 0 0;
  font-size: 0.85rem;
  color: var(--fg-muted);
  line-height: 1.5;
}

.case-detail__attribution {
  margin: 0.25rem 0 0;
}

.mono {
  font-family: var(--font-mono);
}

.field {
  display: grid;
  gap: 0.35rem;
  margin-bottom: 0.75rem;
}

.field label {
  color: var(--fg-muted);
  font-size: 0.85rem;
}

.inline-field {
  display: flex;
  gap: 0.5rem;
}

.cluster-link {
  color: var(--accent);
  word-break: break-all;
}

.linkage-badge {
  padding: 0.15rem 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}

.linkage-badge:disabled {
  cursor: default;
  opacity: 0.7;
}

.timeline {
  display: grid;
  gap: 0.5rem;
  padding: 0;
  margin: 0;
  list-style: none;
}

.timeline__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.timeline__summary {
  flex: 1;
}

.timeline__meta {
  font-size: 0.75rem;
  color: var(--fg-muted);
}

.page-alert {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  color: var(--danger);
  font-size: 0.85rem;
}

.page-notice {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
  color: var(--fg);
  font-size: 0.85rem;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: var(--overlay);
}

.modal {
  width: min(480px, 100%);
  padding: 1.25rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-popover);
}

.modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.modal__header h2 {
  margin: 0;
  font-size: 1.1rem;
}

.modal__subtitle {
  margin: 0.5rem 0 0.75rem;
  color: var(--fg-muted);
  font-size: 0.9rem;
  line-height: 1.5;
}

.modal__form {
  display: grid;
  gap: 0.9rem;
}

.modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
.compare {
  margin-top: 0.8rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--line);
}

.compare h3 {
  margin: 0 0 0.5rem;
  font-size: 0.86rem;
}

.compare__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
}

.compare__col {
  padding: 0.6rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  font-size: 0.82rem;
}

.compare__col p {
  margin: 0 0 0.3rem;
}

.compare__label {
  color: var(--text-faint);
  font-size: 0.72rem;
  font-weight: 600;
  text-transform: uppercase;
}

.compare__changed {
  color: var(--accent-on-tint);
  font-weight: 600;
}

.ai-run {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.7rem;
}

.diff-summary {
  font-size: 0.82rem;
}

.diff-list {
  margin: 0.4rem 0 0;
  padding-left: 1rem;
  color: var(--text-muted);
  font-size: 0.8rem;
}

@media (max-width: 639px) {
  .compare__grid {
    grid-template-columns: 1fr;
  }
}
</style>
