<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRouter } from "vue-router";
import {
  getDashboardSummary,
  listClusters,
  mergeClusters,
  type ClusterDto,
} from "../api/governance";
import { apiAction } from "../api/actions";
import { ApiError } from "../api/client";
import { useAuthStore } from "../stores/auth";
import AppButton from "../ui/AppButton.vue";
import AppSkeleton from "../ui/AppSkeleton.vue";
import EmptyState from "../ui/EmptyState.vue";
import ErrorState from "../ui/ErrorState.vue";
import PageHeader from "../ui/PageHeader.vue";
import UiBadge from "../ui/UiBadge.vue";
import UiCard from "../ui/UiCard.vue";
import {
  CLUSTER_STATUS_ORDER,
  ROOT_CAUSE_ORDER,
  SOURCE_ORDER,
  attentionTiles,
  countRows,
  pendingVerificationRows,
  type GovernanceSummary,
} from "../utils/dashboard";
import {
  recommendationSummary,
  statusTone,
  suggestedClusters,
  signalBucketLabelKey,
} from "../utils/clusters";

interface CaseRow {
  id: string;
  query: string;
  status:
    | "new"
    | "triaged"
    | "attributed"
    | "fixing"
    | "verified"
    | "closed"
    | "reopened";
  severity: "low" | "medium" | "high" | "critical";
  createdAt: string;
}

const { t, locale } = useI18n();
const router = useRouter();
const auth = useAuthStore();

const summary = ref<GovernanceSummary | null>(null);
const pending = ref<ClusterDto[]>([]);
const mergePairs = ref<{ source: ClusterDto; target: ClusterDto }[]>([]);
const recentCases = ref<CaseRow[]>([]);
const ignoredSuggestions = ref<string[]>([]);
const loading = ref(false);
const errorMessage = ref<string | null>(null);
const actionError = ref<string | null>(null);
const merging = ref(false);
const showDetails = ref(false);

const readOnly = computed(() => auth.role === "viewer");
const attention = computed(() =>
  summary.value ? attentionTiles(summary.value) : [],
);
const statusRows = computed(() =>
  summary.value
    ? countRows(CLUSTER_STATUS_ORDER, summary.value.clusters_by_status)
    : [],
);
const rootCauseRows = computed(() =>
  summary.value
    ? countRows(ROOT_CAUSE_ORDER, summary.value.root_cause_distribution)
    : [],
);
const sourceRows = computed(() =>
  summary.value
    ? countRows(SOURCE_ORDER, summary.value.source_distribution)
    : [],
);
const pendingRows = computed(() =>
  summary.value ? pendingVerificationRows(summary.value) : [],
);
const visiblePairs = computed(() =>
  mergePairs.value.filter(
    (pair) => !ignoredSuggestions.value.includes(pair.source.cluster_id),
  ),
);

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function errorMessageFor(error: unknown): string {
  if (error instanceof ApiError && error.code === "forbidden") {
    return t("page.dashboard.errors.forbidden");
  }
  return t("page.dashboard.errors.generic");
}

async function load(): Promise<void> {
  loading.value = true;
  errorMessage.value = null;
  try {
    const [governance, pendingPage, mergePage, caseResult] = await Promise.all([
      getDashboardSummary(),
      listClusters({ attention: "pending_attribution", limit: 5 }),
      listClusters({ attention: "merge_suggestion", limit: 20 }),
      apiAction<{ rows: CaseRow[] }>("case.list"),
    ]);
    summary.value = governance;
    pending.value = pendingPage.clusters;
    mergePairs.value = mergeSuggestions(mergePage.clusters);
    recentCases.value = caseResult.rows.slice(0, 5);
  } catch (error) {
    errorMessage.value = errorMessageFor(error);
  } finally {
    loading.value = false;
  }
}

function mergeSuggestions(clusters: ClusterDto[]) {
  const byId = new Map(clusters.map((cluster) => [cluster.cluster_id, cluster]));
  const pairs: { source: ClusterDto; target: ClusterDto }[] = [];
  for (const source of clusters) {
    for (const target of suggestedClusters(source)) {
      if (pairs.length >= 3) break;
      const fullTarget = byId.get(target.cluster_id);
      if (fullTarget === undefined) continue;
      if (
        pairs.some(
          (pair) =>
            pair.source.cluster_id === source.cluster_id &&
            pair.target.cluster_id === fullTarget.cluster_id,
        )
      ) {
        continue;
      }
      pairs.push({ source, target: fullTarget });
    }
  }
  return pairs;
}

async function acceptMerge(pair: { source: ClusterDto; target: ClusterDto }) {
  const message = t("page.dashboard.merge.confirm", {
    source: pair.source.title,
    target: pair.target.title,
  });
  if (!window.confirm(message)) return;
  merging.value = true;
  actionError.value = null;
  try {
    await mergeClusters({
      cluster_ids: [pair.source.cluster_id, pair.target.cluster_id],
      target_cluster_id: pair.target.cluster_id,
    });
    await load();
  } catch (error) {
    actionError.value = errorMessageFor(error);
  } finally {
    merging.value = false;
  }
}

function ignoreSuggestion(pair: { source: ClusterDto }) {
  ignoredSuggestions.value = [
    ...ignoredSuggestions.value,
    pair.source.cluster_id,
  ];
}

function caseStatusTone(status: CaseRow["status"]) {
  if (status === "new") return "accent";
  if (status === "triaged" || status === "attributed") return "warning";
  if (status === "fixing") return "accent";
  if (status === "verified" || status === "closed") return "success";
  return "danger";
}

onMounted(load);
</script>

<template>
  <section class="dashboard">
    <PageHeader
      :title="t('page.dashboard.title')"
      :description="t('page.dashboard.subtitle')"
    >
      <template #actions>
        <AppButton
          v-if="!readOnly"
          variant="primary"
          @click="router.push('/report')"
        >
          {{ t('layout.actions.report') }}
        </AppButton>
        <AppButton variant="secondary" @click="load">
          {{ t('page.dashboard.reload') }}
        </AppButton>
      </template>
    </PageHeader>

    <ErrorState
      v-if="errorMessage"
      :title="t('page.dashboard.errors.title')"
      :message="errorMessage"
      :retry-label="t('common.retry')"
      @retry="load"
    />
    <AppSkeleton v-else-if="loading && summary === null" :rows="6" variant="card" />

    <template v-else-if="summary">
      <p v-if="actionError" class="dashboard__alert" role="alert">
        {{ actionError }}
      </p>

      <section class="attention-strip" :aria-label="t('page.dashboard.attention.title')">
        <RouterLink
          v-for="tile in attention"
          :key="tile.key"
          class="attention-card"
          :to="{ name: 'clusters', query: { attention: tile.attention } }"
        >
          <span class="attention-card__label">{{ t(tile.labelKey) }}</span>
          <span class="attention-card__value">{{ tile.value }}</span>
          <span class="attention-card__hint">{{ t('page.dashboard.attention.open') }}</span>
        </RouterLink>
      </section>

      <div class="dashboard__grid">
        <UiCard :title="t('page.dashboard.pending.title')">
          <template #actions>
            <RouterLink
              class="dashboard__link"
              :to="{ name: 'clusters', query: { attention: 'pending_attribution' } }"
            >
              {{ t('page.dashboard.pending.viewAll') }}
            </RouterLink>
          </template>
          <EmptyState
            v-if="pending.length === 0"
            :title="t('page.dashboard.pending.emptyTitle')"
            :description="t('page.dashboard.pending.emptyDescription')"
          />
          <ul v-else class="pending-list">
            <li v-for="cluster in pending" :key="cluster.cluster_id" class="pending-item">
              <div class="pending-item__main">
                <RouterLink
                  class="pending-item__title"
                  :to="{ name: 'cluster-detail', params: { id: cluster.cluster_id } }"
                >
                  {{ cluster.title }}
                </RouterLink>
                <p class="pending-item__summary">
                  {{ recommendationSummary(cluster, 90) || t('page.dashboard.pending.noRecommendation') }}
                </p>
                <div class="pending-item__meta">
                  <UiBadge :tone="statusTone(cluster.status)">
                    {{ t(`case.clusterStatus.${cluster.status}`) }}
                  </UiBadge>
                  <span>{{ t(`case.rootCause.${cluster.root_cause_category ?? 'other'}`) }}</span>
                  <span v-if="cluster.confidence !== null">
                    {{ t('page.dashboard.pending.confidence', { value: cluster.confidence }) }}
                  </span>
                  <span>{{ t('page.dashboard.pending.affectedPv', { value: cluster.affected_pv }) }}</span>
                </div>
              </div>
              <AppButton
                variant="secondary"
                size="sm"
                @click="router.push({ name: 'cluster-detail', params: { id: cluster.cluster_id } })"
              >
                {{ t('page.dashboard.pending.review') }}
              </AppButton>
            </li>
          </ul>
        </UiCard>

        <UiCard :title="t('page.dashboard.merge.title')">
          <EmptyState
            v-if="visiblePairs.length === 0"
            :title="t('page.dashboard.merge.emptyTitle')"
            :description="t('page.dashboard.merge.emptyDescription')"
          />
          <ul v-else class="merge-list">
            <li v-for="pair in visiblePairs" :key="pair.source.cluster_id" class="merge-item">
              <div class="merge-item__pair">
                <RouterLink
                  class="merge-item__name"
                  :to="{ name: 'cluster-detail', params: { id: pair.source.cluster_id } }"
                >
                  {{ pair.source.title }}
                </RouterLink>
                <span class="merge-item__arrow" aria-hidden="true">→</span>
                <RouterLink
                  class="merge-item__name"
                  :to="{ name: 'cluster-detail', params: { id: pair.target.cluster_id } }"
                >
                  {{ pair.target.title }}
                </RouterLink>
              </div>
              <p class="merge-item__meta">
                {{ t('page.dashboard.merge.meta', {
                  pv: pair.source.affected_pv + pair.target.affected_pv,
                  signal: t(signalBucketLabelKey(pair.source.signal_bucket)),
                }) }}
              </p>
              <div v-if="!readOnly" class="merge-item__actions">
                <AppButton
                  variant="primary"
                  size="sm"
                  :loading="merging"
                  @click="acceptMerge(pair)"
                >
                  {{ t('page.dashboard.merge.accept') }}
                </AppButton>
                <AppButton variant="ghost" size="sm" @click="ignoreSuggestion(pair)">
                  {{ t('page.dashboard.merge.ignore') }}
                </AppButton>
              </div>
            </li>
          </ul>
        </UiCard>
      </div>

      <UiCard :title="t('page.dashboard.details.title')">
        <template #actions>
          <AppButton variant="ghost" size="sm" @click="showDetails = !showDetails">
            {{ showDetails ? t('common.collapse') : t('common.expand') }}
          </AppButton>
        </template>
        <div v-show="showDetails" class="detail-grid">
          <section>
            <h3 class="detail-title">{{ t('page.dashboard.distribution.status') }}</h3>
            <ul class="count-list">
              <li v-for="row in statusRows" :key="row.key">
                <span>{{ t(`case.clusterStatus.${row.key}`) }}</span>
                <strong>{{ row.count }}</strong>
              </li>
            </ul>
            <p v-if="statusRows.length === 0" class="dashboard__hint">
              {{ t('page.dashboard.empty') }}
            </p>
          </section>
          <section>
            <h3 class="detail-title">{{ t('page.dashboard.distribution.rootCause') }}</h3>
            <ul class="count-list">
              <li v-for="row in rootCauseRows" :key="row.key">
                <span>{{ t(`case.rootCause.${row.key}`) }}</span>
                <strong>{{ row.count }}</strong>
              </li>
            </ul>
          </section>
          <section>
            <h3 class="detail-title">{{ t('page.dashboard.distribution.source') }}</h3>
            <ul class="count-list">
              <li v-for="row in sourceRows" :key="row.key">
                <span>{{ t(`case.source.${row.key}`) }}</span>
                <strong>{{ row.count }}</strong>
              </li>
            </ul>
          </section>
          <section>
            <h3 class="detail-title">{{ t('page.dashboard.pendingVerification') }}</h3>
            <ul class="count-list">
              <li v-for="row in pendingRows" :key="row.key">
                <span>{{ t(`case.clusterStatus.${row.key}`) }}</span>
                <strong>{{ row.count }}</strong>
              </li>
            </ul>
            <p v-if="pendingRows.length === 0" class="dashboard__hint">
              {{ t('page.dashboard.noPendingVerification') }}
            </p>
          </section>
        </div>
      </UiCard>

      <UiCard :title="t('page.dashboard.recentCases')">
        <EmptyState
          v-if="recentCases.length === 0"
          :title="t('page.dashboard.empty')"
        />
        <ul v-else class="recent-list">
          <li v-for="row in recentCases" :key="row.id" class="recent-item">
            <RouterLink
              class="recent-item__query"
              :to="{ name: 'case-detail', params: { id: row.id } }"
            >
              {{ row.query }}
            </RouterLink>
            <UiBadge :tone="caseStatusTone(row.status)">
              {{ t(`case.status.${row.status}`) }}
            </UiBadge>
            <span class="recent-item__date">{{ formatDate(row.createdAt) }}</span>
          </li>
        </ul>
        <RouterLink class="dashboard__link" :to="{ name: 'cases' }">
          {{ t('page.dashboard.openCases') }}
        </RouterLink>
      </UiCard>
    </template>
  </section>
</template>

<style scoped>
.dashboard {
  display: grid;
  gap: 1rem;
}

.dashboard__alert {
  margin: 0;
  padding: 0.6rem 0.8rem;
  border: 1px solid var(--danger-soft);
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  color: var(--danger-on-tint);
  font-size: 0.85rem;
}

.attention-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.75rem;
}

.attention-card {
  display: grid;
  gap: 0.2rem;
  padding: 0.9rem 1rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-card);
}

.attention-card:hover {
  border-color: var(--line-strong);
  color: var(--text);
}

.attention-card__label {
  color: var(--text-muted);
  font-size: 0.78rem;
}

.attention-card__value {
  color: var(--accent);
  font-size: 1.6rem;
  font-weight: 700;
  line-height: 1.1;
}

.attention-card__hint {
  color: var(--text-faint);
  font-size: 0.72rem;
}

.dashboard__grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 1rem;
}

.pending-list,
.merge-list,
.recent-list,
.count-list {
  display: grid;
  gap: 0.6rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.pending-item,
.merge-item,
.recent-item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--line);
}

.pending-item:last-child,
.merge-item:last-child,
.recent-item:last-child {
  border-bottom: none;
}

.pending-item__main {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
  flex: 1;
}

.pending-item__title,
.merge-item__name,
.recent-item__query {
  color: var(--text);
  font-weight: 600;
}

.pending-item__title:hover,
.merge-item__name:hover,
.recent-item__query:hover {
  color: var(--accent);
}

.pending-item__summary,
.merge-item__meta {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.82rem;
}

.pending-item__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  color: var(--text-faint);
  font-size: 0.75rem;
}

.merge-item {
  flex-direction: column;
  align-items: stretch;
}

.merge-item__pair {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

.merge-item__arrow {
  color: var(--text-faint);
}

.merge-item__actions {
  display: flex;
  gap: 0.4rem;
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 1.25rem;
}

.detail-title {
  margin: 0 0 0.5rem;
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-muted);
}

.count-list li {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  font-size: 0.84rem;
}

.recent-item__date {
  margin-left: auto;
  color: var(--text-faint);
  font-size: 0.75rem;
}

.dashboard__link {
  color: var(--accent);
  font-size: 0.82rem;
  font-weight: 600;
}

.dashboard__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.84rem;
}

@media (max-width: 959px) {
  .dashboard__grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 639px) {
  .attention-strip {
    grid-template-columns: 1fr;
  }
}
</style>
