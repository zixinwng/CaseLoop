<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRouter } from "vue-router";
import { ApiError } from "../api/client";
import {
  listClusters,
  mergeClusters,
  type ClusterDto,
} from "../api/governance";
import { useAuthStore } from "../stores/auth";
import UiBadge from "../ui/UiBadge.vue";
import UiButton from "../ui/UiButton.vue";
import UiCard from "../ui/UiCard.vue";
import UiInput from "../ui/UiInput.vue";
import UiTable from "../ui/UiTable.vue";
import {
  CASE_SOURCES,
  CLUSTER_STATUSES,
  ROOT_CAUSE_CATEGORIES,
  SIGNAL_BUCKETS,
  buildMergeConfirmation,
  canMerge,
  isReadOnly,
  linkageBadges,
  mergeTarget,
  rootCauseLabelKey,
  signalBucketLabelKey,
  statusTone,
  toggleClusterSelection,
  type CaseSource,
  type ClusterStatus,
  type RootCauseCategory,
  type SignalBucket,
} from "../utils/clusters";

const { t } = useI18n();
const router = useRouter();
const auth = useAuthStore();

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
const errorKey = ref<string | null>(null);
const noticeKey = ref<string | null>(null);
const confirmOpen = ref(false);

const readOnly = computed(() => isReadOnly(auth.role));
const mergeReady = computed(() => canMerge(selected.value));

const columns = computed(() => [
  ...(readOnly.value
    ? []
    : [{ key: "select", label: t("page.clusters.columns.select") }]),
  { key: "title", label: t("page.clusters.columns.title") },
  { key: "status", label: t("page.clusters.columns.status") },
  { key: "signalBucket", label: t("page.clusters.columns.signalBucket") },
  { key: "rootCause", label: t("page.clusters.columns.rootCause") },
  { key: "affectedPv", label: t("page.clusters.columns.affectedPv") },
  { key: "caseCount", label: t("page.clusters.columns.caseCount") },
  { key: "assignee", label: t("page.clusters.columns.assignee") },
  { key: "linkage", label: t("page.clusters.columns.linkage") },
  { key: "updatedAt", label: t("page.clusters.columns.updatedAt") },
]);

const confirmation = computed(() =>
  buildMergeConfirmation(clusters.value, selected.value),
);
const targetCluster = computed(() =>
  mergeTarget(
    clusters.value.filter((cluster) =>
      selected.value.includes(cluster.cluster_id),
    ),
  ),
);

const KNOWN_ERRORS = new Set([
  "forbidden",
  "invalid_params",
  "not_found",
  "payload_mismatch",
  "invalid_transition",
]);

function errorKeyFor(error: unknown): string {
  if (error instanceof ApiError && KNOWN_ERRORS.has(error.code)) {
    return `page.clusters.errors.${error.code}`;
  }
  return "page.clusters.errors.generic";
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
  errorKey.value = null;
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
      limit: 20,
      cursor: reset ? undefined : (nextCursor.value ?? undefined),
    });
    clusters.value = reset ? page.clusters : [...clusters.value, ...page.clusters];
    nextCursor.value = page.next_cursor;
    if (reset) selected.value = [];
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    loading.value = false;
  }
}

function applyFilters(): void {
  noticeKey.value = null;
  void load(true);
}

function resetFilters(): void {
  statusFilter.value = "";
  rootCauseFilter.value = "";
  signalBucketFilter.value = "";
  sourceFilter.value = "";
  assigneeFilter.value = "";
  query.value = "";
  applyFilters();
}

function toggle(clusterId: string): void {
  selected.value = toggleClusterSelection(selected.value, clusterId);
}

function openConfirm(): void {
  if (!mergeReady.value) return;
  errorKey.value = null;
  confirmOpen.value = true;
}

function closeConfirm(): void {
  if (merging.value) return;
  confirmOpen.value = false;
}

async function confirmMerge(): Promise<void> {
  if (merging.value || !mergeReady.value) return;
  merging.value = true;
  errorKey.value = null;
  try {
    await mergeClusters({
      cluster_ids: selected.value,
      target_cluster_id: confirmation.value.targetId ?? undefined,
    });
    confirmOpen.value = false;
    noticeKey.value = "page.clusters.notices.merged";
    await load(true);
  } catch (error) {
    errorKey.value = errorKeyFor(error);
    confirmOpen.value = false;
  } finally {
    merging.value = false;
  }
}

function openCluster(id: string): void {
  void router.push({ name: "cluster-detail", params: { id } });
}

function onTableClick(event: MouseEvent): void {
  const element = event.target;
  if (!(element instanceof Element)) return;
  if (element.closest("a, button, input, select, textarea, label")) return;
  const row = element.closest("tbody tr");
  if (row === null || row.classList.contains("ui-table__empty")) return;
  const body = row.parentElement;
  if (body === null) return;
  const index = Array.from(body.rows).indexOf(row as HTMLTableRowElement);
  const cluster = clusters.value[index];
  if (cluster !== undefined) openCluster(cluster.cluster_id);
}

onMounted(() => {
  void load(true);
});
</script>

<template>
  <section class="clusters-page">
    <header class="clusters-page__header">
      <div>
        <h1 class="clusters-page__title">{{ t("page.clusters.title") }}</h1>
        <p class="clusters-page__subtitle">{{ t("page.clusters.subtitle") }}</p>
      </div>
      <div class="clusters-page__actions">
        <UiButton variant="secondary" :disabled="loading" @click="load(true)">
          {{ t("page.clusters.reload") }}
        </UiButton>
        <UiButton
          v-if="!readOnly"
          :disabled="!mergeReady || loading || merging"
          @click="openConfirm"
        >
          {{ t("page.clusters.merge") }}
          <span v-if="selected.length > 0">（{{ selected.length }}）</span>
        </UiButton>
      </div>
    </header>

    <UiCard>
      <form class="filters" @submit.prevent="applyFilters">
        <div class="field">
          <label for="cluster-status">{{ t("page.clusters.filters.status") }}</label>
          <select id="cluster-status" v-model="statusFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.clusters.filters.all") }}</option>
            <option v-for="status in CLUSTER_STATUSES" :key="status" :value="status">
              {{ t(`case.clusterStatus.${status}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cluster-root-cause">{{ t("page.clusters.filters.rootCause") }}</label>
          <select id="cluster-root-cause" v-model="rootCauseFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.clusters.filters.all") }}</option>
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
          <label for="cluster-signal-bucket">
            {{ t("page.clusters.filters.signalBucket") }}
          </label>
          <select
            id="cluster-signal-bucket"
            v-model="signalBucketFilter"
            class="ui-select"
            :disabled="loading"
          >
            <option value="">{{ t("page.clusters.filters.all") }}</option>
            <option v-for="bucket in SIGNAL_BUCKETS" :key="bucket" :value="bucket">
              {{ t(signalBucketLabelKey(bucket)) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cluster-source">{{ t("page.clusters.filters.source") }}</label>
          <select id="cluster-source" v-model="sourceFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.clusters.filters.all") }}</option>
            <option v-for="source in CASE_SOURCES" :key="source" :value="source">
              {{ t(`case.source.${source}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cluster-assignee">{{ t("page.clusters.filters.assignee") }}</label>
          <UiInput
            id="cluster-assignee"
            v-model="assigneeFilter"
            :placeholder="t('page.clusters.filters.assigneePlaceholder')"
            :disabled="loading"
          />
        </div>
        <div class="field">
          <label for="cluster-query">{{ t("page.clusters.filters.q") }}</label>
          <UiInput
            id="cluster-query"
            v-model="query"
            :placeholder="t('page.clusters.filters.qPlaceholder')"
            :disabled="loading"
          />
        </div>
        <div class="filters__actions">
          <UiButton variant="secondary" :disabled="loading" @click="resetFilters">
            {{ t("page.clusters.filters.reset") }}
          </UiButton>
          <UiButton type="submit" :disabled="loading">
            {{ t("page.clusters.filters.apply") }}
          </UiButton>
        </div>
      </form>
    </UiCard>

    <p v-if="errorKey" class="page-alert" role="alert">{{ t(errorKey) }}</p>
    <p v-if="noticeKey" class="page-notice" role="status">{{ t(noticeKey) }}</p>

    <div @click="onTableClick">
      <UiTable
        :columns="columns"
        :rows="clusters"
        :empty-text="loading ? t('page.clusters.loading') : t('page.clusters.empty')"
      >
        <template #cell-select="{ row }">
          <input
            type="checkbox"
            class="row-check"
            :checked="selected.includes(String(row.cluster_id))"
            :aria-label="t('page.clusters.selectRow', { title: row.title })"
            @click.stop
            @change="toggle(String(row.cluster_id))"
          />
        </template>
        <template #cell-title="{ row }">
          <RouterLink
            class="cluster-link"
            :to="{ name: 'cluster-detail', params: { id: String(row.cluster_id) } }"
          >
            {{ row.title }}
          </RouterLink>
        </template>
        <template #cell-status="{ row }">
          <UiBadge :tone="statusTone(row.status as ClusterStatus)">
            {{ t(`case.clusterStatus.${row.status}`) }}
          </UiBadge>
        </template>
        <template #cell-signalBucket="{ row }">
          {{ t(signalBucketLabelKey(row.signal_bucket as SignalBucket)) }}
        </template>
        <template #cell-rootCause="{ row }">
          <span v-if="row.root_cause_category">
            {{ t(rootCauseLabelKey(row.root_cause_category as RootCauseCategory)) }}
          </span>
          <span v-else class="muted">{{ t("page.clusters.rootCause.unset") }}</span>
        </template>
        <template #cell-affectedPv="{ row }">
          <span class="mono">{{ row.affected_pv }}</span>
        </template>
        <template #cell-caseCount="{ row }">
          <span class="mono">{{ row.case_count }}</span>
        </template>
        <template #cell-assignee="{ row }">
          {{ row.assignee_id ?? t("page.clusters.unassigned") }}
        </template>
        <template #cell-linkage="{ row }">
          <span
            v-for="badge in linkageBadges(row as unknown as ClusterDto)"
            :key="`${badge.kind}:${badge.value}`"
            class="linkage"
            :title="t(`page.clusters.linkage.${badge.kind}`)"
          >
            {{ t(`page.clusters.linkage.${badge.kind}`) }}: {{ badge.value }}
          </span>
          <span
            v-if="linkageBadges(row as unknown as ClusterDto).length === 0"
            class="muted"
          >
            —
          </span>
        </template>
        <template #cell-updatedAt="{ value }">
          {{ formatDate(String(value)) }}
        </template>
      </UiTable>
    </div>

    <div v-if="nextCursor" class="load-more">
      <UiButton variant="secondary" :disabled="loading" @click="load(false)">
        {{ loading ? t("page.clusters.loading") : t("page.clusters.loadMore") }}
      </UiButton>
    </div>

    <Teleport to="body">
      <div v-if="confirmOpen" class="modal-backdrop" @click.self="closeConfirm">
        <div class="modal" role="dialog" aria-modal="true" :aria-label="t('page.clusters.confirm.title')">
          <header class="modal__header">
            <h2>{{ t("page.clusters.confirm.title") }}</h2>
            <UiButton variant="ghost" @click="closeConfirm">
              {{ t("page.clusters.confirm.cancel") }}
            </UiButton>
          </header>
          <p class="modal__subtitle">{{ t("page.clusters.confirm.subtitle") }}</p>
          <dl class="confirm-meta">
            <div>
              <dt>{{ t("page.clusters.confirm.target") }}</dt>
              <dd>{{ targetCluster?.title ?? "—" }}</dd>
            </div>
            <div>
              <dt>{{ t("page.clusters.confirm.sources") }}</dt>
              <dd>
                {{
                  confirmation.sourceIds
                    .map(
                      (id) =>
                        clusters.find((cluster) => cluster.cluster_id === id)
                          ?.title ?? id,
                    )
                    .join("、") || "—"
                }}
              </dd>
            </div>
          </dl>
          <p v-if="confirmation.missingIds.length > 0" class="page-alert" role="alert">
            {{ t("page.clusters.confirm.missing", { ids: confirmation.missingIds.join(", ") }) }}
          </p>
          <footer class="modal__footer">
            <UiButton variant="secondary" :disabled="merging" @click="closeConfirm">
              {{ t("page.clusters.confirm.cancel") }}
            </UiButton>
            <UiButton
              :disabled="merging || confirmation.missingIds.length > 0"
              @click="confirmMerge"
            >
              {{ merging ? t("page.clusters.merging") : t("page.clusters.confirm.confirm") }}
            </UiButton>
          </footer>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.clusters-page {
  display: grid;
  gap: 1rem;
}

.clusters-page__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.clusters-page__title {
  margin: 0;
  font-size: 1.25rem;
}

.clusters-page__subtitle {
  margin: 0.35rem 0 0;
  color: var(--fg-muted);
  font-size: 0.9rem;
}

.clusters-page__actions {
  display: flex;
  gap: 0.5rem;
}

.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
}

.filters .field {
  flex: 1;
  min-width: 150px;
}

.filters__actions {
  display: flex;
  gap: 0.5rem;
}

.field {
  display: grid;
  gap: 0.35rem;
}

.field label {
  color: var(--fg-muted);
  font-size: 0.85rem;
}

.ui-select {
  width: 100%;
  min-height: 2.25rem;
  padding: 0 0.7rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}

.ui-select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.row-check {
  width: 1rem;
  height: 1rem;
  accent-color: var(--accent);
}

.cluster-link {
  color: var(--fg);
  font-weight: 600;
  text-decoration: none;
}

.cluster-link:hover {
  color: var(--accent);
  text-decoration: underline;
}

.mono {
  font-family: var(--font-mono);
}

.muted {
  color: var(--fg-muted);
}

.linkage {
  display: inline-block;
  margin-right: 0.35rem;
  padding: 0.1rem 0.35rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--fg-muted);
  font-size: 0.72rem;
}

.load-more {
  display: flex;
  justify-content: center;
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
  background: rgb(0 0 0 / 60%);
}

.modal {
  width: min(480px, 100%);
  padding: 1.25rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: 0 18px 50px rgb(0 0 0 / 45%);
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

.confirm-meta {
  display: grid;
  gap: 0.6rem;
  margin: 0;
}

.confirm-meta dt {
  color: var(--fg-muted);
  font-size: 0.75rem;
  text-transform: uppercase;
}

.confirm-meta dd {
  margin: 0.2rem 0 0;
}

.modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
</style>
