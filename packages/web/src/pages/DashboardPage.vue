<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { getDashboardSummary } from "../api/governance";
import { apiAction } from "../api/actions";
import { ApiError } from "../api/client";
import UiBadge from "../ui/UiBadge.vue";
import UiCard from "../ui/UiCard.vue";
import {
  CLUSTER_STATUS_ORDER,
  ROOT_CAUSE_ORDER,
  SOURCE_ORDER,
  countRows,
  governanceTiles,
  pendingVerificationRows,
  type ClusterStatus,
  type GovernanceSummary,
} from "../utils/dashboard";
import { statusTone } from "../utils/clusters";

interface CaseRow {
  id: string;
  query: string;
  status: "new" | "triaged" | "attributed" | "fixing" | "verified" | "closed" | "reopened";
  severity: "low" | "medium" | "high" | "critical";
  createdAt: string;
}

const { t, locale } = useI18n();

const summary = ref<GovernanceSummary | null>(null);
const recentCases = ref<CaseRow[]>([]);
const loading = ref(false);
const errorKey = ref<string | null>(null);

const severityTone: Record<CaseRow["severity"], "neutral" | "accent" | "warning" | "danger"> = {
  low: "neutral",
  medium: "accent",
  high: "warning",
  critical: "danger",
};

const tiles = computed(() => (summary.value ? governanceTiles(summary.value) : []));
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

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function caseStatusTone(
  status: CaseRow["status"],
): "accent" | "success" | "warning" | "danger" | "neutral" {
  if (status === "new") return "accent";
  if (status === "triaged" || status === "attributed") return "warning";
  if (status === "fixing") return "accent";
  if (status === "verified" || status === "closed") return "success";
  return "danger";
}

async function load(): Promise<void> {
  loading.value = true;
  errorKey.value = null;
  try {
    const [governance, caseResult] = await Promise.all([
      getDashboardSummary(),
      apiAction<{ rows: CaseRow[] }>("case.list"),
    ]);
    summary.value = governance;
    recentCases.value = caseResult.rows.slice(0, 5);
  } catch (error) {
    errorKey.value =
      error instanceof ApiError && error.code === "forbidden"
        ? "page.dashboard.errors.forbidden"
        : "page.dashboard.errors.generic";
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="dashboard">
    <header class="dashboard__header">
      <div>
        <h1 class="dashboard__title">{{ t("page.dashboard.title") }}</h1>
        <p class="dashboard__subtitle">{{ t("page.dashboard.subtitle") }}</p>
      </div>
      <div class="dashboard__links">
        <RouterLink class="dashboard__link" :to="{ name: 'clusters' }">
          {{ t("page.dashboard.openClusters") }}
        </RouterLink>
        <RouterLink class="dashboard__link" :to="{ name: 'cases' }">
          {{ t("page.dashboard.openCases") }}
        </RouterLink>
      </div>
    </header>

    <p v-if="loading && summary === null" class="dashboard__hint">
      {{ t("page.dashboard.loading") }}
    </p>
    <p v-if="errorKey" class="dashboard__alert" role="alert">
      {{ t(errorKey) }}
    </p>

    <template v-if="summary">
      <div class="kpi-grid">
        <UiCard
          v-for="tile in tiles"
          :key="tile.key"
          class="kpi"
          :title="t(tile.labelKey)"
        >
          <p class="kpi__value">{{ tile.value }}</p>
        </UiCard>
      </div>

      <div class="dashboard__grid">
        <UiCard :title="t('page.dashboard.distribution.status')">
          <ul class="distribution">
            <li v-for="row in statusRows" :key="row.key">
              <UiBadge :tone="statusTone(row.key as ClusterStatus)">
                {{ t(`case.clusterStatus.${row.key}`) }}
              </UiBadge>
              <span class="distribution__count">{{ row.count }}</span>
            </li>
          </ul>
          <p v-if="statusRows.length === 0" class="dashboard__hint">
            {{ t("page.dashboard.empty") }}
          </p>
        </UiCard>

        <UiCard :title="t('page.dashboard.distribution.rootCause')">
          <ul class="distribution">
            <li v-for="row in rootCauseRows" :key="row.key">
              <span>{{ t(`case.rootCause.${row.key}`) }}</span>
              <span class="distribution__count">{{ row.count }}</span>
            </li>
          </ul>
          <p v-if="rootCauseRows.length === 0" class="dashboard__hint">
            {{ t("page.dashboard.empty") }}
          </p>
        </UiCard>

        <UiCard :title="t('page.dashboard.distribution.source')">
          <ul class="distribution">
            <li v-for="row in sourceRows" :key="row.key">
              <span>{{ t(`case.source.${row.key}`) }}</span>
              <span class="distribution__count">{{ row.count }}</span>
            </li>
          </ul>
          <p v-if="sourceRows.length === 0" class="dashboard__hint">
            {{ t("page.dashboard.empty") }}
          </p>
        </UiCard>

        <UiCard :title="t('page.dashboard.pendingVerification')">
          <ul class="distribution">
            <li v-for="row in pendingRows" :key="row.key">
              <UiBadge :tone="statusTone(row.key as ClusterStatus)">
                {{ t(`case.clusterStatus.${row.key}`) }}
              </UiBadge>
              <span class="distribution__count">{{ row.count }}</span>
            </li>
          </ul>
          <p v-if="pendingRows.length === 0" class="dashboard__hint">
            {{ t("page.dashboard.noPendingVerification") }}
          </p>
          <RouterLink class="dashboard__link" :to="{ name: 'clusters' }">
            {{ t("page.dashboard.reviewVerification") }}
          </RouterLink>
        </UiCard>
      </div>

      <UiCard :title="t('page.dashboard.recentCases')">
        <ul v-if="recentCases.length > 0" class="recent-list">
          <li v-for="row in recentCases" :key="row.id">
            <RouterLink
              class="recent-list__main"
              :to="{ name: 'case-detail', params: { id: row.id } }"
            >
              {{ row.query }}
            </RouterLink>
            <UiBadge :tone="caseStatusTone(row.status)">
              {{ t(`case.status.${row.status}`) }}
            </UiBadge>
            <UiBadge :tone="severityTone[row.severity]">
              {{ t(`case.severity.${row.severity}`) }}
            </UiBadge>
            <span class="recent-list__meta">{{ formatDate(row.createdAt) }}</span>
          </li>
        </ul>
        <p v-else class="dashboard__hint">{{ t("page.dashboard.empty") }}</p>
      </UiCard>

      <UiCard :title="t('page.dashboard.quickLinks')">
        <div class="quick-links">
          <RouterLink class="dashboard__link" :to="{ name: 'clusters' }">
            {{ t("page.dashboard.links.clusters") }}
          </RouterLink>
          <RouterLink class="dashboard__link" :to="{ name: 'report' }">
            {{ t("page.dashboard.links.report") }}
          </RouterLink>
          <RouterLink class="dashboard__link" :to="{ name: 'admin-integrations' }">
            {{ t("page.dashboard.links.integrations") }}
          </RouterLink>
          <RouterLink class="dashboard__link" :to="{ name: 'admin-llm-providers' }">
            {{ t("page.dashboard.links.llmProviders") }}
          </RouterLink>
        </div>
      </UiCard>
    </template>
  </section>
</template>

<style scoped>
.dashboard {
  display: grid;
  gap: 1rem;
}

.dashboard__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.dashboard__title {
  margin: 0;
  font-size: 1.25rem;
}

.dashboard__subtitle {
  margin: 0.35rem 0 0;
  color: var(--fg-muted);
  font-size: 0.9rem;
}

.dashboard__links {
  display: flex;
  gap: 0.75rem;
}

.dashboard__link {
  color: var(--accent);
  font-size: 0.9rem;
  text-decoration: none;
}

.dashboard__link:hover {
  text-decoration: underline;
}

.dashboard__hint {
  margin: 0;
  color: var(--fg-muted);
  font-size: 0.9rem;
}

.dashboard__alert {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  color: var(--danger-fg);
  font-size: 0.9rem;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.75rem;
}

.kpi__value {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 1.8rem;
  font-weight: 600;
}

.dashboard__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 0.75rem;
}

.distribution {
  display: grid;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.distribution li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.distribution__count {
  font-family: var(--font-mono);
  font-weight: 600;
}

.recent-list {
  display: grid;
  gap: 0.6rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.recent-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding-bottom: 0.6rem;
  border-bottom: 1px solid var(--border);
}

.recent-list li:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.recent-list__main {
  color: var(--fg);
  font-weight: 600;
  text-decoration: none;
}

.recent-list__main:hover {
  text-decoration: underline;
}

.recent-list__meta {
  color: var(--fg-muted);
  font-size: 0.8rem;
}

.quick-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}
</style>
