<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { ApiError } from "../api/client";
import {
  listClusters,
  mergeClusters,
  type ClusterDto,
} from "../api/governance";
import { useAuthStore } from "../stores/auth";
import AppButton from "../ui/AppButton.vue";
import DataTable, { type DataTableColumn } from "../ui/DataTable.vue";
import EmptyState from "../ui/EmptyState.vue";
import FilterBar from "../ui/FilterBar.vue";
import PageHeader from "../ui/PageHeader.vue";
import UiBadge from "../ui/UiBadge.vue";
import {
  CASE_SOURCES,
  CLUSTER_STATUSES,
  ROOT_CAUSE_CATEGORIES,
  SIGNAL_BUCKETS,
  ATTENTION_BY_TAB,
  attentionTabFromQuery,
  buildMergeConfirmation,
  canMerge,
  isReadOnly,
  linkageBadges,
  recommendationSummary,
  rootCauseLabelKey,
  signalBucketLabelKey,
  statusTone,
  visibleSuggestionChips,
  type CaseSource,
  type ClusterAttentionTab,
  type ClusterStatus,
  type RootCauseCategory,
  type SignalBucket,
} from "../utils/clusters";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const tab = ref<ClusterAttentionTab>(
  attentionTabFromQuery(
    typeof route.query.attention === "string" ? route.query.attention : undefined,
  ),
);
const statusFilter = ref<ClusterStatus | "">("");
const rootCauseFilter = ref<RootCauseCategory | "">("");
const signalBucketFilter = ref<SignalBucket | "">("");
const sourceFilter = ref<CaseSource | "">("");
const assigneeFilter = ref("");
const query = ref("");

const clusters = ref<ClusterDto[]>([]);
const nextCursor = ref<string | null>(null);
const selected = ref<string[]>([]);
const loading = ref(false);
const merging = ref(false);
const errorMessage = ref<string | null>(null);
const notice = ref<string | null>(null);
const confirmOpen = ref(false);

const readOnly = computed(() => isReadOnly(auth.role));
const mergeReady = computed(() => canMerge(selected.value));
const activeFilters = computed(
  () =>
    [
      statusFilter.value,
      rootCauseFilter.value,
      signalBucketFilter.value,
      sourceFilter.value,
      assigneeFilter.value,
      query.value,
    ].filter((value) => value !== "").length,
);

const columns = computed<DataTableColumn[]>(() => [
  { key: "title", label: t("page.clusters.columns.title") },
  { key: "status", label: t("page.clusters.columns.status") },
  { key: "suggestions", label: t("page.clusters.columns.suggestions") },
  { key: "recommendation", label: t("page.clusters.columns.recommendation") },
  { key: "rootCause", label: t("page.clusters.columns.rootCause") },
  { key: "signalBucket", label: t("page.clusters.columns.signalBucket"), hiddenOnPhone: true },
  { key: "affectedPv", label: t("page.clusters.columns.affectedPv") },
  { key: "caseCount", label: t("page.clusters.columns.caseCount") },
  { key: "assignee", label: t("page.clusters.columns.assignee"), hiddenOnPhone: true },
  { key: "linkage", label: t("page.clusters.columns.linkage"), hiddenOnPhone: true },
]);

const TABS: { key: ClusterAttentionTab; labelKey: string }[] = [
  { key: "pending", labelKey: "page.clusters.tabs.pending" },
  { key: "merge", labelKey: "page.clusters.tabs.merge" },
  { key: "all", labelKey: "page.clusters.tabs.all" },
];

const confirmation = computed(() =>
  buildMergeConfirmation(clusters.value, selected.value),
);
const targetCluster = computed(() =>
  clusters.value.find(
    (cluster) => cluster.cluster_id === confirmation.value.targetId,
  ),
);
const sourceClusters = computed(() =>
  confirmation.value.sourceIds
    .map((id) => clusters.value.find((cluster) => cluster.cluster_id === id))
    .filter((cluster): cluster is ClusterDto => cluster !== undefined),
);

const KNOWN_ERRORS = new Set([
  "forbidden",
  "invalid_params",
  "not_found",
  "payload_mismatch",
  "invalid_transition",
]);

function errorMessageFor(error: unknown): string {
  if (error instanceof ApiError && KNOWN_ERRORS.has(error.code)) {
    return t(`page.clusters.errors.${error.code}`);
  }
  return t("page.clusters.errors.generic");
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

async function load(reset: boolean): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  errorMessage.value = null;
  try {
    const page = await listClusters({
      status: statusFilter.value === "" ? [] : [statusFilter.value],
      rootCauseCategory:
        rootCauseFilter.value === "" ? undefined : rootCauseFilter.value,
      signalBucket:
        signalBucketFilter.value === "" ? undefined : signalBucketFilter.value,
      source: sourceFilter.value === "" ? undefined : sourceFilter.value,
      assigneeId: assigneeFilter.value,
      q: query.value,
      attention: ATTENTION_BY_TAB[tab.value],
      limit: 20,
      cursor: reset ? undefined : (nextCursor.value ?? undefined),
    });
    clusters.value = reset ? page.clusters : [...clusters.value, ...page.clusters];
    nextCursor.value = page.next_cursor;
    if (reset) selected.value = [];
  } catch (error) {
    errorMessage.value = errorMessageFor(error);
  } finally {
    loading.value = false;
  }
}

function selectTab(next: ClusterAttentionTab) {
  tab.value = next;
  nextCursor.value = null;
  void router.replace({
    query: { ...route.query, attention: ATTENTION_BY_TAB[next] },
  });
  void load(true);
}

function resetFilters() {
  statusFilter.value = "";
  rootCauseFilter.value = "";
  signalBucketFilter.value = "";
  sourceFilter.value = "";
  assigneeFilter.value = "";
  query.value = "";
  void load(true);
}

function openRow(row: Record<string, unknown>) {
  const id = row.cluster_id;
  if (typeof id === "string") {
    void router.push({ name: "cluster-detail", params: { id } });
  }
}

async function confirmMerge() {
  if (!mergeReady.value) return;
  merging.value = true;
  errorMessage.value = null;
  notice.value = null;
  try {
    await mergeClusters({
      cluster_ids: selected.value,
      ...(confirmation.value.targetId === null
        ? {}
        : { target_cluster_id: confirmation.value.targetId }),
    });
    confirmOpen.value = false;
    selected.value = [];
    notice.value = t("page.clusters.notices.merged");
    await load(true);
  } catch (error) {
    errorMessage.value = errorMessageFor(error);
  } finally {
    merging.value = false;
  }
}

watch(
  () => route.query.attention,
  (value) => {
    const next = attentionTabFromQuery(
      typeof value === "string" ? value : undefined,
    );
    if (next !== tab.value) {
      tab.value = next;
      void load(true);
    }
  },
);

onMounted(() => {
  void load(true);
});
</script>

<template>
  <section class="clusters">
    <PageHeader
      :title="t('page.clusters.title')"
      :description="t('page.clusters.subtitle')"
    >
      <template #actions>
        <AppButton variant="secondary" @click="load(true)">
          {{ t('page.clusters.reload') }}
        </AppButton>
        <AppButton
          v-if="!readOnly"
          variant="primary"
          :disabled="!mergeReady"
          :loading="merging"
          @click="confirmOpen = true"
        >
          {{ t('page.clusters.merge') }}
        </AppButton>
      </template>
    </PageHeader>

    <div class="segmented" role="tablist" :aria-label="t('page.clusters.tabs.label')">
      <button
        v-for="item in TABS"
        :key="item.key"
        type="button"
        role="tab"
        class="segmented__item"
        :class="{ 'segmented__item--active': tab === item.key }"
        :aria-selected="tab === item.key"
        @click="selectTab(item.key)"
      >
        {{ t(item.labelKey) }}
      </button>
    </div>

    <FilterBar
      v-model:search="query"
      :active-count="activeFilters"
      :loading="loading"
      :search-placeholder="t('page.clusters.filters.qPlaceholder')"
      :reset-label="t('page.clusters.filters.reset')"
      @reset="resetFilters"
    >
      <select v-model="statusFilter" class="clusters__select" :aria-label="t('page.clusters.filters.status')">
        <option value="">{{ t('page.clusters.filters.all') }}</option>
        <option v-for="status in CLUSTER_STATUSES" :key="status" :value="status">
          {{ t(`case.clusterStatus.${status}`) }}
        </option>
      </select>
      <select v-model="rootCauseFilter" class="clusters__select" :aria-label="t('page.clusters.filters.rootCause')">
        <option value="">{{ t('page.clusters.filters.all') }}</option>
        <option v-for="category in ROOT_CAUSE_CATEGORIES" :key="category" :value="category">
          {{ t(`case.rootCause.${category}`) }}
        </option>
      </select>
      <select v-model="signalBucketFilter" class="clusters__select" :aria-label="t('page.clusters.filters.signalBucket')">
        <option value="">{{ t('page.clusters.filters.all') }}</option>
        <option v-for="bucket in SIGNAL_BUCKETS" :key="bucket" :value="bucket">
          {{ t(`case.signalBucket.${bucket}`) }}
        </option>
      </select>
      <select v-model="sourceFilter" class="clusters__select" :aria-label="t('page.clusters.filters.source')">
        <option value="">{{ t('page.clusters.filters.all') }}</option>
        <option v-for="source in CASE_SOURCES" :key="source" :value="source">
          {{ t(`case.source.${source}`) }}
        </option>
      </select>
      <input
        v-model="assigneeFilter"
        class="clusters__input"
        :placeholder="t('page.clusters.filters.assigneePlaceholder')"
        :aria-label="t('page.clusters.filters.assignee')"
        @keyup.enter="load(true)"
      />
      <AppButton variant="secondary" size="sm" @click="load(true)">
        {{ t('page.clusters.filters.apply') }}
      </AppButton>
    </FilterBar>

    <p v-if="notice" class="clusters__notice" role="status">{{ notice }}</p>

    <DataTable
      :columns="columns"
      :rows="clusters"
      row-key="cluster_id"
      :loading="loading"
      :error="errorMessage"
      :empty-title="t('page.clusters.empty')"
      :empty-description="t('page.clusters.emptyHint')"
      :error-title="t('page.clusters.errors.title')"
      :retry-label="t('common.retry')"
      :selectable="!readOnly"
      :selected="selected"
      @update:selected="selected = $event"
      @row-click="openRow"
      @retry="load(true)"
    >
      <template #cell-title="{ row }">
        <div class="cluster-title">
          <RouterLink
            class="cluster-title__link"
            :to="{ name: 'cluster-detail', params: { id: row.cluster_id } }"
            @click.stop
          >
            {{ row.title }}
          </RouterLink>
          <span class="cluster-title__meta">{{ row.cluster_id }}</span>
        </div>
      </template>
      <template #cell-status="{ row }">
        <UiBadge :tone="statusTone(row.status as ClusterStatus)">
          {{ t(`case.clusterStatus.${row.status}`) }}
        </UiBadge>
      </template>
      <template #cell-suggestions="{ row }">
        <div v-if="visibleSuggestionChips(row as ClusterDto).visible.length > 0" class="chips">
          <RouterLink
            v-for="chip in visibleSuggestionChips(row as ClusterDto).visible"
            :key="chip.cluster_id"
            class="chip"
            :to="{ name: 'cluster-detail', params: { id: chip.cluster_id } }"
            @click.stop
          >
            {{ chip.title }}
          </RouterLink>
          <span v-if="visibleSuggestionChips(row as ClusterDto).overflow > 0" class="chip chip--muted">
            +{{ visibleSuggestionChips(row as ClusterDto).overflow }}
          </span>
        </div>
        <span v-else class="clusters__muted">{{ t('page.clusters.suggestions.none') }}</span>
      </template>
      <template #cell-recommendation="{ row }">
        <span v-if="recommendationSummary(row as ClusterDto)" class="clusters__summary">
          {{ recommendationSummary(row as ClusterDto) }}
        </span>
        <span v-else class="clusters__muted">{{ t('page.clusters.suggestions.noRecommendation') }}</span>
      </template>
      <template #cell-rootCause="{ row }">
        <span v-if="row.root_cause_category">
          {{ t(rootCauseLabelKey(row.root_cause_category as RootCauseCategory)) }}
        </span>
        <span v-else class="clusters__muted">{{ t('page.clusters.rootCause.unset') }}</span>
      </template>
      <template #cell-signalBucket="{ row }">
        {{ t(signalBucketLabelKey(row.signal_bucket as SignalBucket)) }}
      </template>
      <template #cell-affiliated="{ row }">{{ row.affected_pv }}</template>
      <template #cell-affectedPv="{ row }">{{ row.affected_pv }}</template>
      <template #cell-caseCount="{ row }">{{ row.case_count }}</template>
      <template #cell-assignee="{ row }">
        {{ row.assignee_id ?? t('page.clusters.unassigned') }}
      </template>
      <template #cell-linkage="{ row }">
        <div class="chips">
          <UiBadge
            v-for="badge in linkageBadges(row as ClusterDto)"
            :key="badge.kind + badge.value"
            tone="neutral"
          >
            {{ badge.value }}
          </UiBadge>
          <span v-if="linkageBadges(row as ClusterDto).length === 0" class="clusters__muted">—</span>
        </div>
      </template>
      <template #cell-updatedAt="{ row }">{{ formatDate(String(row.updated_at)) }}</template>
    </DataTable>

    <div v-if="nextCursor" class="clusters__more">
      <AppButton variant="secondary" :loading="loading" @click="load(false)">
        {{ t('page.clusters.loadMore') }}
      </AppButton>
    </div>

    <div v-if="confirmOpen" class="dialog" role="dialog" aria-modal="true" aria-labelledby="merge-title">
      <div class="dialog__panel">
        <h2 id="merge-title" class="dialog__title">{{ t('page.clusters.confirm.title') }}</h2>
        <p class="dialog__subtitle">{{ t('page.clusters.confirm.subtitle') }}</p>
        <dl class="dialog__facts">
          <div>
            <dt>{{ t('page.clusters.confirm.target') }}</dt>
            <dd>{{ targetCluster?.title ?? '—' }}</dd>
          </div>
          <div>
            <dt>{{ t('page.clusters.confirm.sources') }}</dt>
            <dd>{{ sourceClusters.map((cluster) => cluster.title).join('、') || '—' }}</dd>
          </div>
          <div v-if="sourceClusters.some((cluster) => visibleSuggestionChips(cluster).visible.length > 0)">
            <dt>{{ t('page.clusters.confirm.aiRelation') }}</dt>
            <dd>{{ t('page.clusters.confirm.aiRelationHint') }}</dd>
          </div>
        </dl>
        <p v-if="confirmation.missingIds.length > 0" class="dialog__error">
          {{ t('page.clusters.confirm.missing', { ids: confirmation.missingIds.join(', ') }) }}
        </p>
        <div class="dialog__actions">
          <AppButton variant="secondary" @click="confirmOpen = false">
            {{ t('page.clusters.confirm.cancel') }}
          </AppButton>
          <AppButton variant="primary" :loading="merging" @click="confirmMerge">
            {{ t('page.clusters.confirm.confirm') }}
          </AppButton>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.clusters {
  display: grid;
  gap: 0.35rem;
}

.segmented {
  display: inline-flex;
  gap: 0.2rem;
  padding: 0.2rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--surface-raised);
  width: fit-content;
  margin-bottom: 0.75rem;
}

.segmented__item {
  min-height: var(--tap-min);
  padding: 0 0.8rem;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
}

.segmented__item--active {
  background: var(--surface);
  color: var(--accent-on-tint);
  box-shadow: var(--shadow-sm);
}

.clusters__select,
.clusters__input {
  min-height: var(--tap-min);
  padding: 0 0.6rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.84rem;
}

.clusters__input {
  min-width: 150px;
}

.cluster-title {
  display: grid;
  gap: 0.1rem;
}

.cluster-title__link {
  color: var(--text);
  font-weight: 600;
}

.cluster-title__link:hover {
  color: var(--accent);
}

.cluster-title__meta {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 0.68rem;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.chip {
  display: inline-flex;
  align-items: center;
  max-width: 12rem;
  padding: 0.1rem 0.45rem;
  border: 1px solid var(--accent-soft);
  border-radius: var(--radius-full);
  background: var(--accent-soft);
  color: var(--accent-on-tint);
  font-size: 0.72rem;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip--muted {
  border-color: var(--line);
  background: var(--surface-raised);
  color: var(--text-muted);
}

.clusters__summary {
  color: var(--text-muted);
  font-size: 0.8rem;
}

.clusters__muted {
  color: var(--text-faint);
  font-size: 0.78rem;
}

.clusters__notice {
  margin: 0 0 0.5rem;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius-sm);
  background: var(--success-soft);
  color: var(--success-on-tint);
  font-size: 0.82rem;
}

.clusters__more {
  display: flex;
  justify-content: center;
  margin-top: 0.9rem;
}

.dialog {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: var(--overlay);
}

.dialog__panel {
  width: min(520px, 100%);
  padding: 1.2rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--surface);
  box-shadow: var(--shadow);
}

.dialog__title {
  margin: 0 0 0.35rem;
  font-size: 1.05rem;
}

.dialog__subtitle {
  margin: 0 0 0.9rem;
  color: var(--text-muted);
  font-size: 0.85rem;
}

.dialog__facts {
  display: grid;
  gap: 0.5rem;
  margin: 0 0 0.9rem;
}

.dialog__facts div {
  display: grid;
  grid-template-columns: 6rem minmax(0, 1fr);
  gap: 0.6rem;
  font-size: 0.85rem;
}

.dialog__facts dt {
  color: var(--text-faint);
}

.dialog__facts dd {
  margin: 0;
}

.dialog__error {
  color: var(--danger);
  font-size: 0.82rem;
}

.dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
</style>
