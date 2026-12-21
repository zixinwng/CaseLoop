<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { ApiError } from "../api/client";
import {
  getCluster,
  pushClusterToRulePilot,
  runClusterAttribution,
  splitCluster,
  updateCluster,
  type ClusterDetailDto,
  type ClusterEventDto,
} from "../api/governance";
import { useAuthStore } from "../stores/auth";
import AppButton from "../ui/AppButton.vue";
import PageHeader from "../ui/PageHeader.vue";
import UiBadge from "../ui/UiBadge.vue";
import UiCard from "../ui/UiCard.vue";
import UiInput from "../ui/UiInput.vue";
import UiTimeline from "../ui/UiTimeline.vue";
import {
  ROOT_CAUSE_CATEGORIES,
  isReadOnly,
  linkageBadges,
  rootCauseLabelKey,
  signalBucketLabelKey,
  statusTone,
  type ClusterStatus,
  type RootCauseCategory,
} from "../utils/clusters";

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const auth = useAuthStore();

const cluster = ref<ClusterDetailDto | null>(null);
const loading = ref(false);
const errorKey = ref<string | null>(null);
const noticeKey = ref<string | null>(null);
const noticeParams = ref<Record<string, string | number>>({});
const busy = ref<string | null>(null);

const readOnly = computed(() => isReadOnly(auth.role));
const clusterId = computed(() => String(route.params.id ?? ""));

const attributionForm = reactive({
  category: "" as RootCauseCategory | "",
  summary: "",
  confidence: "",
});
const attributionError = ref<string | null>(null);

const assigneeInput = ref("");
const linkageOpen = ref(false);
const linkageForm = reactive({ rulesetVersion: "", experimentId: "" });
const linkageError = ref<string | null>(null);

const splitOpen = ref(false);
const splitCases = ref<string[]>([]);
const splitForm = reactive({ targetClusterId: "", title: "" });
const splitError = ref<string | null>(null);

const KNOWN_ERRORS = new Set([
  "forbidden",
  "not_found",
  "invalid_params",
  "invalid_assignee",
  "invalid_transition",
  "payload_mismatch",
  "encryption_not_configured",
]);

function errorKeyFor(error: unknown, scope = "page.clusterDetail.errors"): string {
  if (error instanceof ApiError && KNOWN_ERRORS.has(error.code)) {
    return `${scope}.${error.code}`;
  }
  return `${scope}.generic`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function detailText(detail: unknown): string | null {
  if (detail === null || detail === undefined) return null;
  if (typeof detail === "string") return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return null;
  }
}

function eventTitle(event: ClusterEventDto): string {
  const detail = event.detail;
  if (detail !== null && typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    const summary = record.summary ?? record.message ?? record.reason;
    if (typeof summary === "string" && summary !== "") return summary;
  }
  return event.action;
}

const timelineItems = computed(() =>
  (cluster.value?.events ?? []).map((event, index) => ({
    id: `${event.created_at}-${index}`,
    kind: event.action,
    title: eventTitle(event),
    detail: detailText(event.detail),
    meta: `${formatDate(event.created_at)}${
      event.actor_id === null ? "" : ` · ${event.actor_id}`
    }`,
  })),
);

const badges = computed(() =>
  cluster.value === null ? [] : linkageBadges(cluster.value),
);

const needsManualAttribution = computed(
  () =>
    cluster.value !== null &&
    cluster.value.root_cause_category === null &&
    cluster.value.status === "open",
);

async function load(): Promise<void> {
  if (clusterId.value === "") return;
  loading.value = true;
  errorKey.value = null;
  try {
    cluster.value = await getCluster(clusterId.value);
    assigneeInput.value = cluster.value.assignee_id ?? "";
    attributionForm.category =
      cluster.value.root_cause_category ?? ("" as RootCauseCategory | "");
    attributionForm.summary = cluster.value.root_cause_summary ?? "";
    attributionForm.confidence =
      cluster.value.confidence === null ? "" : String(cluster.value.confidence);
    linkageForm.rulesetVersion = cluster.value.linked_ruleset_version ?? "";
    linkageForm.experimentId = cluster.value.linked_experiment_id ?? "";
  } catch (error) {
    if (error instanceof ApiError && error.code === "forbidden") {
      errorKey.value = "page.clusterDetail.errors.forbidden";
    } else if (error instanceof ApiError && error.code === "not_found") {
      errorKey.value = "page.clusterDetail.errors.notFound";
    } else {
      errorKey.value = "page.clusterDetail.errors.generic";
    }
  } finally {
    loading.value = false;
  }
}

async function saveAttribution(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  attributionError.value = null;

  if (attributionForm.category === "") {
    attributionError.value = "page.clusterDetail.attribution.required";
    return;
  }
  const confidenceText = attributionForm.confidence.trim();
  const confidence = confidenceText === "" ? null : Number(confidenceText);
  if (
    confidence !== null &&
    (!Number.isInteger(confidence) || confidence < 0 || confidence > 100)
  ) {
    attributionError.value = "page.clusterDetail.attribution.invalidConfidence";
    return;
  }

  busy.value = "attribution";
  try {
    cluster.value = await updateCluster(cluster.value.cluster_id, {
      root_cause_category: attributionForm.category,
      root_cause_summary: attributionForm.summary.trim() || null,
      confidence,
      status: "attributed",
    });
    noticeKey.value = "page.clusterDetail.notices.attributed";
    await load();
  } catch (error) {
    attributionError.value = errorKeyFor(error, "page.clusterDetail.errors");
  } finally {
    busy.value = null;
  }
}

async function confirmAttribution(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  busy.value = "attribution";
  try {
    await updateCluster(cluster.value.cluster_id, { status: "attributed" });
    noticeKey.value = "page.clusterDetail.notices.attributed";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

async function rejectAttribution(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  if (!window.confirm(t("page.clusterDetail.attribution.rejectConfirm"))) return;
  busy.value = "attribution";
  try {
    await updateCluster(cluster.value.cluster_id, {
      root_cause_category: null,
      root_cause_summary: null,
      confidence: null,
      status: "open",
    });
    noticeKey.value = "page.clusterDetail.notices.rejected";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

async function rerunAttribution(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  busy.value = "attribution-run";
  try {
    const result = await runClusterAttribution(cluster.value.cluster_id);
    noticeKey.value = result.enqueued
      ? "page.clusterDetail.notices.attributionEnqueued"
      : "page.clusterDetail.notices.attributionNotEnqueued";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

const editingRecommendation = ref(false);
const recommendationDraft = ref("");
const suggestionsDraft = ref("");
const recommendationError = ref<string | null>(null);

function openRecommendationEdit(): void {
  if (cluster.value === null) return;
  recommendationDraft.value = cluster.value.recommendation ?? "";
  suggestionsDraft.value = (cluster.value.suggested_merge_cluster_ids ?? []).join(
    ", ",
  );
  recommendationError.value = null;
  editingRecommendation.value = true;
}

async function saveRecommendation(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  busy.value = "recommendation";
  recommendationError.value = null;
  const ids = suggestionsDraft.value
    .split(/[,\s]+/u)
    .map((id) => id.trim())
    .filter((id) => id !== "");
  try {
    cluster.value = await updateCluster(cluster.value.cluster_id, {
      recommendation: recommendationDraft.value.trim() || null,
      suggested_merge_cluster_ids: ids.length === 0 ? null : ids,
    });
    editingRecommendation.value = false;
    noticeKey.value = "page.clusterDetail.notices.recommendationSaved";
  } catch (error) {
    recommendationError.value = errorKeyFor(error, "page.clusterDetail.errors");
  } finally {
    busy.value = null;
  }
}

const pushError = ref<string | null>(null);
const pushed = ref<{ handoffId: string; workbenchUrl: string | null } | null>(
  null,
);

async function pushToRulePilot(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  busy.value = "push";
  pushError.value = null;
  try {
    // A stable key means a failed retry reuses the same delivery id.
    const result = await pushClusterToRulePilot(
      cluster.value.cluster_id,
      `cluster-${cluster.value.cluster_id}`,
    );
    pushed.value = {
      handoffId: result.handoff_id,
      workbenchUrl: result.workbench_url,
    };
    noticeKey.value = "page.clusterDetail.notices.handoffSent";
    await load();
  } catch (error) {
    if (error instanceof ApiError && error.code === "integration_not_configured") {
      pushError.value = "page.clusterDetail.handoff.notConfigured";
    } else {
      pushError.value = errorKeyFor(error, "page.clusterDetail.handoff.errors");
    }
  } finally {
    busy.value = null;
  }
}

async function saveAssignee(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  busy.value = "assignee";
  try {
    await updateCluster(cluster.value.cluster_id, {
      assignee_id: assigneeInput.value.trim() || null,
    });
    noticeKey.value = "page.clusterDetail.notices.assignee";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

function openLinkage(): void {
  if (cluster.value === null) return;
  linkageError.value = null;
  linkageForm.rulesetVersion = cluster.value.linked_ruleset_version ?? "";
  linkageForm.experimentId = cluster.value.linked_experiment_id ?? "";
  linkageOpen.value = true;
}

function closeLinkage(): void {
  if (busy.value === "linkage") return;
  linkageOpen.value = false;
}

async function saveLinkage(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  const version = linkageForm.rulesetVersion.trim();
  if (version !== "" && !/^rp-[a-z0-9-]+-v\d+$/u.test(version)) {
    linkageError.value = "page.clusterDetail.linkage.invalidVersion";
    return;
  }
  busy.value = "linkage";
  linkageError.value = null;
  try {
    await updateCluster(cluster.value.cluster_id, {
      linked_ruleset_version: version === "" ? null : version,
      linked_experiment_id: linkageForm.experimentId.trim() || null,
    });
    linkageOpen.value = false;
    noticeKey.value = "page.clusterDetail.notices.linkage";
    await load();
  } catch (error) {
    linkageError.value = errorKeyFor(error, "page.clusterDetail.errors");
  } finally {
    busy.value = null;
  }
}

async function transitionTo(to: ClusterStatus): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  busy.value = `status:${to}`;
  try {
    await updateCluster(cluster.value.cluster_id, { status: to });
    noticeKey.value = "page.clusterDetail.notices.transition";
    await load();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    busy.value = null;
  }
}

function openSplit(): void {
  splitCases.value = [];
  splitForm.targetClusterId = "";
  splitForm.title = "";
  splitError.value = null;
  splitOpen.value = true;
}

function closeSplit(): void {
  if (busy.value === "split") return;
  splitOpen.value = false;
}

function toggleSplitCase(caseId: string): void {
  splitCases.value = splitCases.value.includes(caseId)
    ? splitCases.value.filter((id) => id !== caseId)
    : [...splitCases.value, caseId];
}

async function submitSplit(): Promise<void> {
  if (cluster.value === null || busy.value !== null) return;
  if (splitCases.value.length === 0) {
    splitError.value = "page.clusterDetail.split.required";
    return;
  }
  if (
    splitForm.targetClusterId.trim() !== "" &&
    splitForm.targetClusterId.trim() === cluster.value.cluster_id
  ) {
    splitError.value = "page.clusterDetail.split.sameTarget";
    return;
  }

  busy.value = "split";
  splitError.value = null;
  try {
    const result = await splitCluster(cluster.value.cluster_id, {
      case_ids: splitCases.value,
      ...(splitForm.targetClusterId.trim() === ""
        ? {}
        : { target_cluster_id: splitForm.targetClusterId.trim() }),
      ...(splitForm.title.trim() === "" ? {} : { title: splitForm.title.trim() }),
    });
    splitOpen.value = false;
    noticeKey.value = "page.clusterDetail.notices.split";
    noticeParams.value = { moved: result.moved_cases };
    await load();
    if (result.created_cluster_id !== undefined) {
      void router.push({
        name: "cluster-detail",
        params: { id: result.created_cluster_id },
      });
    }
  } catch (error) {
    splitError.value = errorKeyFor(error, "page.clusterDetail.split.errors");
  } finally {
    busy.value = null;
  }
}

async function exportCluster(): Promise<void> {
  if (cluster.value === null) return;
  const payload = JSON.stringify(cluster.value, null, 2);
  try {
    await navigator.clipboard.writeText(payload);
    noticeKey.value = "page.clusterDetail.notices.exportedCopied";
  } catch {
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `cluster-${cluster.value.cluster_id}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    noticeKey.value = "page.clusterDetail.notices.exported";
  }
}

onMounted(load);
</script>

<template>
  <section class="cluster-detail">
    <header class="cluster-detail__header">
      <div>
        <RouterLink class="cluster-detail__back" :to="{ name: 'clusters' }">
          {{ t("page.clusterDetail.back") }}
        </RouterLink>
        <h1 class="cluster-detail__title">
          {{ cluster?.title ?? t("page.clusterDetail.title") }}
        </h1>
        <p v-if="cluster" class="cluster-detail__meta">
          {{ t("page.clusterDetail.header.caseCount", { count: cluster.case_count }) }}
          ·
          {{ t("page.clusterDetail.header.affectedPv", { pv: cluster.affected_pv }) }}
        </p>
      </div>
      <div v-if="cluster" class="cluster-detail__badges">
        <UiBadge :tone="statusTone(cluster.status)">
          {{ t(`case.clusterStatus.${cluster.status}`) }}
        </UiBadge>
        <UiBadge tone="neutral">
          {{ t(signalBucketLabelKey(cluster.signal_bucket)) }}
        </UiBadge>
        <button
          v-for="badge in badges"
          :key="`${badge.kind}:${badge.value}`"
          type="button"
          class="linkage-badge"
          :disabled="readOnly"
          @click="openLinkage"
        >
          {{ t(`page.clusterDetail.linkage.${badge.kind}`) }}：{{ badge.value }}
        </button>
        <AppButton variant="secondary" :disabled="readOnly" @click="openLinkage">
          {{ t("page.clusterDetail.linkage.bind") }}
        </AppButton>
        <AppButton variant="secondary" @click="exportCluster">
          {{ t("page.clusterDetail.export") }}
        </AppButton>
      </div>
    </header>

    <p v-if="readOnly" class="cluster-detail__hint">
      {{ t("page.clusterDetail.readOnlyHint") }}
    </p>
    <p v-if="loading && cluster === null" class="cluster-detail__hint">
      {{ t("page.clusterDetail.loading") }}
    </p>
    <p v-if="errorKey" class="page-alert" role="alert">{{ t(errorKey) }}</p>
    <p v-if="noticeKey" class="page-notice" role="status">
      {{ t(noticeKey, noticeParams) }}
    </p>

    <template v-if="cluster">
      <UiCard :title="t('page.clusterDetail.sections.overview')">
        <dl class="overview">
          <div>
            <dt>{{ t("page.clusterDetail.header.assignee") }}</dt>
            <dd class="assignee-row">
              <UiInput
                v-model="assigneeInput"
                :placeholder="t('page.clusterDetail.assignee.placeholder')"
                :disabled="readOnly || busy !== null"
              />
              <AppButton
                v-if="!readOnly"
                variant="secondary"
                :disabled="busy !== null"
                @click="saveAssignee"
              >
                {{ busy === "assignee" ? t("page.clusterDetail.saving") : t("page.clusterDetail.save") }}
              </AppButton>
            </dd>
          </div>
          <div>
            <dt>{{ t("page.clusterDetail.header.updatedAt") }}</dt>
            <dd>{{ formatDate(cluster.updated_at) }}</dd>
          </div>
        </dl>

        <div v-if="!readOnly && cluster.allowed_transitions.length > 0" class="status-actions">
          <span class="status-actions__label">{{ t("page.clusterDetail.transitions.label") }}</span>
          <AppButton
            v-for="to in cluster.allowed_transitions"
            :key="to"
            variant="secondary"
            :disabled="busy !== null"
            @click="transitionTo(to)"
          >
            {{
              busy === `status:${to}`
                ? t("page.clusterDetail.saving")
                : t("page.clusterDetail.transitions.button", {
                    status: t(`case.clusterStatus.${to}`),
                  })
            }}
          </AppButton>
        </div>
      </UiCard>

      <UiCard :title="t('page.clusterDetail.sections.attribution')">
        <template v-if="cluster.root_cause_category">
          <div class="attribution">
            <div>
              <p class="attribution__category">
                {{ t(rootCauseLabelKey(cluster.root_cause_category)) }}
              </p>
              <p class="attribution__summary">{{ cluster.root_cause_summary }}</p>
              <p class="cluster-detail__hint">
                {{
                  cluster.confidence === null
                    ? t("page.clusterDetail.attribution.noConfidence")
                    : t("page.clusterDetail.attribution.confidence", {
                        value: cluster.confidence,
                      })
                }}
              </p>
              <div v-if="cluster.recommendation" class="recommendation">
                <p class="recommendation__label">
                  {{ t("page.clusterDetail.attribution.recommendation") }}
                </p>
                <p class="recommendation__text">{{ cluster.recommendation }}</p>
              </div>
              <div
                v-if="cluster.suggested_merge_clusters.length > 0"
                class="suggestions"
              >
                <p class="recommendation__label">
                  {{ t("page.clusterDetail.attribution.suggestions") }}
                </p>
                <div class="chips">
                  <RouterLink
                    v-for="suggestion in cluster.suggested_merge_clusters"
                    :key="suggestion.cluster_id"
                    class="chip"
                    :to="{
                      name: 'cluster-detail',
                      params: { id: suggestion.cluster_id },
                    }"
                  >
                    {{ suggestion.title }}
                  </RouterLink>
                </div>
              </div>
            </div>
            <div v-if="!readOnly" class="attribution__actions">
              <AppButton
                v-if="cluster.status === 'open'"
                :disabled="busy !== null"
                @click="confirmAttribution"
              >
                {{ t("page.clusterDetail.attribution.confirm") }}
              </AppButton>
              <AppButton variant="secondary" :disabled="busy !== null" @click="rerunAttribution">
                {{ busy === "attribution-run" ? t("page.clusterDetail.attribution.rerunning") : t("page.clusterDetail.attribution.rerun") }}
              </AppButton>
              <AppButton
                v-if="cluster.status === 'open' || cluster.status === 'attributed'"
                variant="danger"
                :disabled="busy !== null"
                @click="rejectAttribution"
              >
                {{ t("page.clusterDetail.attribution.reject") }}
              </AppButton>
            </div>
          </div>
        </template>

        <template v-else>
          <p class="cluster-detail__hint">
            {{ t("page.clusterDetail.attribution.noAttribution") }}
          </p>
          <p v-if="needsManualAttribution" class="cluster-detail__hint">
            {{ t("page.clusterDetail.attribution.manualHint") }}
          </p>
          <form v-if="!readOnly" class="attribution-form" @submit.prevent="saveAttribution">
            <div class="field">
              <label for="cluster-root-category">
                {{ t("page.clusterDetail.attribution.category") }}
              </label>
              <select
                id="cluster-root-category"
                v-model="attributionForm.category"
                class="ui-select"
                :disabled="busy !== null"
              >
                <option value="">{{ t("page.clusterDetail.attribution.categoryUnset") }}</option>
                <option
                  v-for="category in ROOT_CAUSE_CATEGORIES"
                  :key="category"
                  :value="category"
                >
                  {{ t(rootCauseLabelKey(category)) }}
                </option>
              </select>
            </div>
            <div class="field">
              <label for="cluster-root-summary">
                {{ t("page.clusterDetail.attribution.summary") }}
              </label>
              <textarea
                id="cluster-root-summary"
                v-model="attributionForm.summary"
                class="ui-textarea"
                rows="3"
                :placeholder="t('page.clusterDetail.attribution.summaryPlaceholder')"
                :disabled="busy !== null"
              />
            </div>
            <div class="field">
              <label for="cluster-root-confidence">
                {{ t("page.clusterDetail.attribution.confidenceLabel") }}
              </label>
              <UiInput
                id="cluster-root-confidence"
                v-model="attributionForm.confidence"
                :placeholder="t('page.clusterDetail.attribution.confidencePlaceholder')"
                :disabled="busy !== null"
              />
            </div>
            <p v-if="attributionError" class="page-alert" role="alert">
              {{ t(attributionError) }}
            </p>
            <div class="attribution-form__actions">
              <AppButton type="submit" :disabled="busy !== null">
                {{ t("page.clusterDetail.attribution.submit") }}
              </AppButton>
            </div>
          </form>
        </template>

        <div v-if="!readOnly" class="recommendation-edit">
          <AppButton
            v-if="!editingRecommendation"
            variant="secondary"
            size="sm"
            :disabled="busy !== null"
            @click="openRecommendationEdit"
          >
            {{ t("page.clusterDetail.attribution.editRecommendation") }}
          </AppButton>
          <form v-else class="recommendation-form" @submit.prevent="saveRecommendation">
            <div class="field">
              <label for="cluster-recommendation">
                {{ t("page.clusterDetail.attribution.recommendation") }}
              </label>
              <textarea
                id="cluster-recommendation"
                v-model="recommendationDraft"
                class="ui-textarea"
                rows="3"
                :disabled="busy !== null"
                :placeholder="t('page.clusterDetail.attribution.recommendationPlaceholder')"
              />
            </div>
            <div class="field">
              <label for="cluster-suggestions">
                {{ t("page.clusterDetail.attribution.suggestions") }}
              </label>
              <UiInput
                id="cluster-suggestions"
                v-model="suggestionsDraft"
                :disabled="busy !== null"
                :placeholder="t('page.clusterDetail.attribution.suggestionsPlaceholder')"
              />
            </div>
            <p v-if="recommendationError" class="page-alert" role="alert">
              {{ t(recommendationError) }}
            </p>
            <div class="attribution-form__actions">
              <AppButton variant="secondary" size="sm" @click="editingRecommendation = false">
                {{ t("page.clusterDetail.cancel") }}
              </AppButton>
              <AppButton type="submit" size="sm" :disabled="busy !== null">
                {{ t("page.clusterDetail.save") }}
              </AppButton>
            </div>
          </form>
        </div>

        <div class="handoff">
          <div class="handoff__status">
            <p class="recommendation__label">{{ t("page.clusterDetail.handoff.title") }}</p>
            <p v-if="cluster.last_handoff" class="cluster-detail__hint">
              {{
                t("page.clusterDetail.handoff.last", {
                  status: t(`page.clusterDetail.handoff.status.${cluster.last_handoff.status}`),
                  time: formatDate(cluster.last_handoff.created_at),
                })
              }}
              <a
                v-if="cluster.last_handoff.workbench_url"
                :href="cluster.last_handoff.workbench_url"
                target="_blank"
                rel="noreferrer"
              >
                {{ t("page.clusterDetail.handoff.open") }}
              </a>
            </p>
            <p v-else class="cluster-detail__hint">
              {{ t("page.clusterDetail.handoff.never") }}
            </p>
            <p v-if="pushed?.workbenchUrl" class="cluster-detail__hint">
              <a :href="pushed.workbenchUrl" target="_blank" rel="noreferrer">
                {{ t("page.clusterDetail.handoff.open") }}
              </a>
            </p>
            <p v-if="pushError" class="page-alert" role="alert">
              {{ t(pushError) }}
              <RouterLink to="/admin/integrations">
                {{ t("page.clusterDetail.handoff.configure") }}
              </RouterLink>
            </p>
          </div>
          <AppButton
            v-if="!readOnly"
            variant="primary"
            :loading="busy === 'push'"
            :disabled="busy !== null"
            @click="pushToRulePilot"
          >
            {{ t("page.clusterDetail.handoff.push") }}
          </AppButton>
        </div>
      </UiCard>

      <UiCard :title="t('page.clusterDetail.sections.representatives')">
        <p class="cluster-detail__hint">
          {{ t("page.clusterDetail.representatives.hint") }}
        </p>
        <ul v-if="cluster.representative_queries.length > 0" class="representatives">
          <li
            v-for="query in cluster.representative_queries"
            :key="query.case_id"
            class="representatives__item"
          >
            <div class="representatives__main">
              <RouterLink
                class="case-link"
                :to="{ name: 'case-detail', params: { id: query.case_id } }"
              >
                {{ query.query }}
              </RouterLink>
              <span class="mono">{{ query.affected_pv }} PV</span>
              <UiBadge
                v-for="tag in query.symptom_tags"
                :key="tag"
                tone="neutral"
              >
                {{ tag }}
              </UiBadge>
            </div>
            <RouterLink
              class="representatives__snapshot"
              :to="{ name: 'case-detail', params: { id: query.case_id } }"
            >
              {{ t("page.clusterDetail.representatives.snapshot") }}
            </RouterLink>
          </li>
        </ul>
        <p v-else class="cluster-detail__hint">
          {{ t("page.clusterDetail.representatives.empty") }}
        </p>
        <div v-if="!readOnly" class="representatives__actions">
          <AppButton variant="secondary" :disabled="busy !== null" @click="openSplit">
            {{ t("page.clusterDetail.split.action") }}
          </AppButton>
        </div>
      </UiCard>

      <UiCard :title="t('page.clusterDetail.sections.timeline')">
        <UiTimeline
          :items="timelineItems"
          :empty-text="t('page.clusterDetail.timeline.empty')"
        />
      </UiCard>
    </template>

    <Teleport to="body">
      <div v-if="linkageOpen" class="modal-backdrop" @click.self="closeLinkage">
        <div class="modal" role="dialog" aria-modal="true" :aria-label="t('page.clusterDetail.linkage.title')">
          <header class="modal__header">
            <h2>{{ t("page.clusterDetail.linkage.title") }}</h2>
            <AppButton variant="ghost" @click="closeLinkage">
              {{ t("page.clusterDetail.close") }}
            </AppButton>
          </header>
          <p class="modal__subtitle">{{ t("page.clusterDetail.linkage.subtitle") }}</p>
          <form class="modal__form" @submit.prevent="saveLinkage">
            <div class="field">
              <label for="cluster-ruleset-version">
                {{ t("page.clusterDetail.linkage.ruleset") }}
              </label>
              <UiInput
                id="cluster-ruleset-version"
                v-model="linkageForm.rulesetVersion"
                placeholder="rp-main-v13"
                :disabled="busy !== null"
              />
            </div>
            <div class="field">
              <label for="cluster-experiment-id">
                {{ t("page.clusterDetail.linkage.experiment") }}
              </label>
              <UiInput
                id="cluster-experiment-id"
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
                {{ t("page.clusterDetail.cancel") }}
              </AppButton>
              <AppButton type="submit" :disabled="busy !== null">
                {{ t("page.clusterDetail.save") }}
              </AppButton>
            </footer>
          </form>
        </div>
      </div>

      <div v-if="splitOpen" class="modal-backdrop" @click.self="closeSplit">
        <div class="modal" role="dialog" aria-modal="true" :aria-label="t('page.clusterDetail.split.title')">
          <header class="modal__header">
            <h2>{{ t("page.clusterDetail.split.title") }}</h2>
            <AppButton variant="ghost" @click="closeSplit">
              {{ t("page.clusterDetail.close") }}
            </AppButton>
          </header>
          <p class="modal__subtitle">{{ t("page.clusterDetail.split.subtitle") }}</p>

          <ul v-if="cluster" class="split-cases">
            <li
              v-for="query in cluster.representative_queries"
              :key="query.case_id"
            >
              <label>
                <input
                  type="checkbox"
                  :checked="splitCases.includes(query.case_id)"
                  @change="toggleSplitCase(query.case_id)"
                />
                <span>{{ query.query }}</span>
                <span class="muted mono">{{ query.case_id }}</span>
              </label>
            </li>
          </ul>

          <form class="modal__form" @submit.prevent="submitSplit">
            <div class="field">
              <label for="split-target">{{ t("page.clusterDetail.split.target") }}</label>
              <UiInput
                id="split-target"
                v-model="splitForm.targetClusterId"
                :placeholder="t('page.clusterDetail.split.targetPlaceholder')"
                :disabled="busy !== null"
              />
            </div>
            <div class="field">
              <label for="split-title">{{ t("page.clusterDetail.split.newTitle") }}</label>
              <UiInput
                id="split-title"
                v-model="splitForm.title"
                :placeholder="t('page.clusterDetail.split.newTitlePlaceholder')"
                :disabled="busy !== null"
              />
            </div>
            <p v-if="splitError" class="page-alert" role="alert">
              {{ t(splitError) }}
            </p>
            <footer class="modal__footer">
              <AppButton variant="secondary" :disabled="busy !== null" @click="closeSplit">
                {{ t("page.clusterDetail.cancel") }}
              </AppButton>
              <AppButton
                type="submit"
                :disabled="busy !== null || splitCases.length === 0"
              >
                {{ busy === "split" ? t("page.clusterDetail.split.submitting") : t("page.clusterDetail.split.submit") }}
              </AppButton>
            </footer>
          </form>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.cluster-detail {
  display: grid;
  gap: 1rem;
}

.cluster-detail__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.cluster-detail__back {
  color: var(--fg-muted);
  font-size: 0.85rem;
  text-decoration: none;
}

.cluster-detail__title {
  margin: 0.25rem 0 0;
  font-size: 1.4rem;
}

.cluster-detail__meta {
  margin: 0.35rem 0 0;
  color: var(--fg-muted);
  font-size: 0.88rem;
}

.cluster-detail__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.cluster-detail__hint {
  margin: 0.35rem 0 0;
  color: var(--fg-muted);
  font-size: 0.85rem;
  line-height: 1.5;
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

.overview {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  margin: 0;
}

.overview dt {
  color: var(--fg-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.overview dd {
  margin: 0.2rem 0 0;
}

.assignee-row {
  display: flex;
  gap: 0.5rem;
}

.status-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-top: 1rem;
}

.status-actions__label {
  color: var(--fg-muted);
  font-size: 0.8rem;
}

.attribution {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.attribution__category {
  margin: 0;
  font-weight: 700;
}

.attribution__summary {
  margin: 0.35rem 0 0;
  line-height: 1.6;
}

.attribution__actions {
  display: flex;
  gap: 0.5rem;
}

.attribution-form {
  display: grid;
  gap: 0.85rem;
  max-width: 40rem;
  margin-top: 0.75rem;
}

.attribution-form__actions {
  display: flex;
  justify-content: flex-end;
}

.field {
  display: grid;
  gap: 0.35rem;
}

.field label {
  color: var(--fg-muted);
  font-size: 0.85rem;
}

.ui-select,
.ui-textarea {
  width: 100%;
  min-height: 2.25rem;
  padding: 0 0.7rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}

.ui-textarea {
  padding: 0.55rem 0.7rem;
  resize: vertical;
}

.ui-select:disabled,
.ui-textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.representatives {
  display: grid;
  gap: 0.5rem;
  margin: 0.5rem 0 0;
  padding: 0;
  list-style: none;
}

.representatives__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--border);
}

.representatives__main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.representatives__snapshot {
  color: var(--accent);
  font-size: 0.8rem;
  text-decoration: none;
}

.representatives__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 0.75rem;
}

.case-link {
  color: var(--fg);
  font-weight: 600;
  text-decoration: none;
}

.case-link:hover {
  text-decoration: underline;
}

.mono {
  font-family: var(--font-mono);
  font-size: 0.78rem;
}

.muted {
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
  width: min(560px, 100%);
  max-height: calc(100vh - 2rem);
  overflow-y: auto;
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
  margin-top: 0.75rem;
}

.modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}

.split-cases {
  display: grid;
  gap: 0.4rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.split-cases label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
}

.split-cases input {
  accent-color: var(--accent);
}
.recommendation,
.suggestions,
.recommendation-edit,
.handoff {
  margin-top: 0.75rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--line);
}

.recommendation__label {
  margin: 0 0 0.25rem;
  color: var(--text-faint);
  font-size: 0.74rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.recommendation__text {
  margin: 0;
  color: var(--text);
  font-size: 0.88rem;
  line-height: 1.55;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 0.12rem 0.5rem;
  border: 1px solid var(--accent-soft);
  border-radius: var(--radius-full);
  background: var(--accent-soft);
  color: var(--accent-on-tint);
  font-size: 0.74rem;
  font-weight: 600;
}

.recommendation-form {
  display: grid;
  gap: 0.6rem;
}

.handoff {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.handoff__status {
  min-width: 0;
}
</style>
