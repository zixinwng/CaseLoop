<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRouter } from "vue-router";
import { apiAction } from "../api/actions";
import { ApiError } from "../api/client";
import { importCases, type ImportResponse } from "../api/governance";
import { useAuthStore } from "../stores/auth";
import AppButton from "../ui/AppButton.vue";
import DataTable from "../ui/DataTable.vue";
import FilterBar from "../ui/FilterBar.vue";
import PageHeader from "../ui/PageHeader.vue";
import UiBadge from "../ui/UiBadge.vue";
import UiInput from "../ui/UiInput.vue";
import {
  buildCaseCreateInput,
  detectImportFormat,
  summarizeImport,
  validateImportFile,
  type CaseSeverity,
} from "../utils/cases";

const CASE_STATUSES = [
  "new",
  "triaged",
  "attributed",
  "fixing",
  "verified",
  "closed",
  "reopened",
] as const;
const CASE_SOURCES = [
  "manual",
  "queryjudge",
  "online_signal",
  "feedback",
  "csv_import",
] as const;
const CASE_SEVERITIES = ["low", "medium", "high", "critical"] as const;
const SIGNAL_TYPES = [
  "zero_result",
  "low_relevance",
  "low_ctr",
  "feedback",
  "other",
] as const;

type CaseStatus = (typeof CASE_STATUSES)[number];
type CaseSource = (typeof CASE_SOURCES)[number];
type SignalType = (typeof SIGNAL_TYPES)[number];

interface CaseRow {
  id: string;
  query: string;
  title: string | null;
  description: string | null;
  source: CaseSource;
  status: CaseStatus;
  severity: CaseSeverity;
  signalType: SignalType;
  affectedPv: number;
  clusterId: string | null;
  assigneeId: string | null;
  variantKey: string | null;
  experimentId: string | null;
  createdAt: string;
  updatedAt: string;
  deduped?: boolean;
}

interface CaseListOutput {
  rows: CaseRow[];
  nextCursor?: string;
}

const { t, locale } = useI18n();
const router = useRouter();
const auth = useAuthStore();

const statusFilter = ref<CaseStatus | "">("");
const sourceFilter = ref<CaseSource | "">("");
const severityFilter = ref<CaseSeverity | "">("");
const signalTypeFilter = ref<SignalType | "">("");
const clusterFilter = ref("");
const assigneeFilter = ref("");
const variantKeyFilter = ref("");

const rows = ref<CaseRow[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const exporting = ref(false);
const errorKey = ref<string | null>(null);
const noticeKey = ref<string | null>(null);

const canWrite = computed(() => auth.role !== "viewer");
const activeFilters = computed(
  () =>
    [
      statusFilter.value,
      sourceFilter.value,
      severityFilter.value,
      signalTypeFilter.value,
      clusterFilter.value,
      assigneeFilter.value,
      variantKeyFilter.value,
    ].filter((value) => value !== "").length,
);

const createOpen = ref(false);
const createSubmitting = ref(false);
const createErrorKey = ref<string | null>(null);
const createForm = reactive({
  query: "",
  title: "",
  description: "",
  severity: "medium" as CaseSeverity,
  variantKey: "",
  affectedPv: "0",
  experimentId: "",
  symptomTags: "",
});
const dedupedCase = ref<{ id: string; query: string } | null>(null);

const importOpen = ref(false);
const importFileName = ref("");
const importContent = ref("");
const importFormat = ref<"csv" | "jsonl" | null>(null);
const importPreviewText = ref("");
const importFileErrorKey = ref<string | null>(null);
const importErrorKey = ref<string | null>(null);
const importSubmitting = ref(false);
const importResult = ref<ImportResponse | null>(null);
const importCommitted = ref<ImportResponse | null>(null);

const KNOWN_ERRORS = new Set([
  "forbidden",
  "invalid_params",
  "not_found",
  "batch_too_large",
]);

const columns = computed(() => [
  { key: "query", label: t("page.cases.columns.query") },
  { key: "status", label: t("page.cases.columns.status") },
  { key: "severity", label: t("page.cases.columns.severity") },
  { key: "source", label: t("page.cases.columns.source") },
  { key: "signalType", label: t("page.cases.columns.signalType") },
  { key: "affectedPv", label: t("page.cases.columns.affectedPv") },
  { key: "clusterId", label: t("page.cases.columns.cluster") },
  { key: "createdAt", label: t("page.cases.columns.createdAt") },
]);

const statusTone: Record<CaseStatus, "accent" | "success" | "warning" | "danger" | "neutral"> = {
  new: "accent",
  triaged: "warning",
  attributed: "warning",
  fixing: "accent",
  verified: "success",
  closed: "success",
  reopened: "danger",
};

const severityTone: Record<CaseSeverity, "neutral" | "accent" | "warning" | "danger"> = {
  low: "neutral",
  medium: "accent",
  high: "warning",
  critical: "danger",
};

const importSummary = computed(() =>
  importResult.value === null ? null : summarizeImport(importResult.value),
);
const committedSummary = computed(() =>
  importCommitted.value === null ? null : summarizeImport(importCommitted.value),
);

function errorKeyFor(error: unknown): string {
  if (error instanceof ApiError && KNOWN_ERRORS.has(error.code)) {
    return `page.cases.errors.${error.code}`;
  }
  return "page.cases.errors.generic";
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function listInput(cursor: string | null): Record<string, string> {
  const input: Record<string, string> = {};
  if (statusFilter.value !== "") input.status = statusFilter.value;
  if (sourceFilter.value !== "") input.source = sourceFilter.value;
  if (severityFilter.value !== "") input.severity = severityFilter.value;
  if (signalTypeFilter.value !== "") input.signalType = signalTypeFilter.value;
  if (clusterFilter.value.trim() !== "") input.clusterId = clusterFilter.value.trim();
  if (assigneeFilter.value.trim() !== "") input.assigneeId = assigneeFilter.value.trim();
  if (variantKeyFilter.value.trim() !== "") {
    input.variantKey = variantKeyFilter.value.trim();
  }
  if (cursor !== null) input.cursor = cursor;
  return input;
}

async function load(reset: boolean): Promise<void> {
  if (loading.value) return;

  loading.value = true;
  errorKey.value = null;
  try {
    const page = await apiAction<CaseListOutput>(
      "case.list",
      listInput(reset ? null : nextCursor.value),
    );
    rows.value = reset ? page.rows : [...rows.value, ...page.rows];
    nextCursor.value = page.nextCursor ?? null;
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
  sourceFilter.value = "";
  severityFilter.value = "";
  signalTypeFilter.value = "";
  clusterFilter.value = "";
  assigneeFilter.value = "";
  variantKeyFilter.value = "";
  applyFilters();
}

/** Awaiting attribution is exactly status=triaged: triaged ⟺ no confirmed attribution. */
function filterAwaitingAttribution(): void {
  statusFilter.value = "triaged";
  applyFilters();
}

function loadMore(): void {
  if (nextCursor.value !== null) {
    void load(false);
  }
}

function openCreate(): void {
  createForm.query = "";
  createForm.title = "";
  createForm.description = "";
  createForm.severity = "medium";
  createForm.variantKey = "";
  createForm.affectedPv = "0";
  createForm.experimentId = "";
  createForm.symptomTags = "";
  createErrorKey.value = null;
  dedupedCase.value = null;
  createOpen.value = true;
}

function closeCreate(): void {
  if (createSubmitting.value) return;
  createOpen.value = false;
}

function openCase(id: string): void {
  createOpen.value = false;
  importOpen.value = false;
  void router.push({ name: "case-detail", params: { id } });
}

function onTableClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest("a, button, input, select, textarea")) return;

  const tableRow = target.closest("tbody tr");
  if (tableRow === null || tableRow.classList.contains("ui-table__empty")) {
    return;
  }
  const body = tableRow.parentElement;
  if (body === null) return;
  const index = Array.from(body.rows).indexOf(tableRow as HTMLTableRowElement);
  const row = rows.value[index];
  if (row !== undefined) openCase(row.id);
}

async function exportCases(): Promise<void> {
  if (exporting.value) return;
  exporting.value = true;
  errorKey.value = null;
  noticeKey.value = null;
  try {
    const filters: Record<string, string> = {};
    if (statusFilter.value !== "") filters.status = statusFilter.value;
    if (sourceFilter.value !== "") filters.source = sourceFilter.value;
    if (severityFilter.value !== "") filters.severity = severityFilter.value;
    const result = await apiAction<{
      filename: string;
      contentType: string;
      content: string;
      rowCount: number;
      truncated: boolean;
    }>("case.export", filters);

    const blob = new Blob([result.content], { type: result.contentType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.filename;
    anchor.click();
    URL.revokeObjectURL(url);
    noticeKey.value = result.truncated
      ? "page.cases.notices.exportedTruncated"
      : "page.cases.notices.exported";
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    exporting.value = false;
  }
}

async function submitCreate(): Promise<void> {
  if (createSubmitting.value) return;
  const query = createForm.query.trim();
  if (query === "") return;

  createSubmitting.value = true;
  createErrorKey.value = null;
  dedupedCase.value = null;
  try {
    const input = buildCaseCreateInput({
      query,
      severity: createForm.severity,
      title: createForm.title,
      description: createForm.description,
      variantKey: createForm.variantKey,
      affectedPv: Number(createForm.affectedPv) || 0,
      experimentId: createForm.experimentId,
      symptomTags: createForm.symptomTags,
    });

    const result = await apiAction<CaseRow>("case.create", input);
    if (result.deduped === true) {
      dedupedCase.value = { id: result.id, query: result.query };
      return;
    }

    createOpen.value = false;
    noticeKey.value = "page.cases.notices.created";
    await load(true);
  } catch (error) {
    createErrorKey.value = errorKeyFor(error);
  } finally {
    createSubmitting.value = false;
  }
}

function openImport(): void {
  importFileName.value = "";
  importContent.value = "";
  importFormat.value = null;
  importPreviewText.value = "";
  importFileErrorKey.value = null;
  importErrorKey.value = null;
  importResult.value = null;
  importCommitted.value = null;
  importOpen.value = true;
}

function closeImport(): void {
  if (importSubmitting.value) return;
  importOpen.value = false;
}

async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file === undefined) return;

  importFileName.value = file.name;
  importFormat.value = detectImportFormat(file.name);
  importResult.value = null;
  importCommitted.value = null;
  importErrorKey.value = null;
  importContent.value = "";
  importPreviewText.value = "";

  const tooLarge = validateImportFile(file.size);
  if (tooLarge !== null) {
    importFileErrorKey.value = tooLarge;
    return;
  }
  if (importFormat.value === null) {
    importFileErrorKey.value = "page.cases.import.errors.unsupported";
    return;
  }

  const content = await file.text().catch(() => null);
  if (content === null) {
    importFileErrorKey.value = "page.cases.import.errors.readFailed";
    return;
  }
  const rowCount =
    importFormat.value === "jsonl"
      ? content.split(/\r?\n/u).filter((line) => line.trim() !== "").length
      : undefined;
  const limitError = validateImportFile(file.size, {
    ...(rowCount === undefined ? {} : { rowCount }),
  });
  if (limitError !== null) {
    importFileErrorKey.value = limitError;
    return;
  }

  importFileErrorKey.value = null;
  importContent.value = content;
  importPreviewText.value = content.split(/\r?\n/u).slice(0, 8).join("\n");
}

async function runDryRun(): Promise<void> {
  if (importSubmitting.value || importFormat.value === null) return;
  if (importContent.value.trim() === "") {
    importFileErrorKey.value = "page.cases.import.errors.empty";
    return;
  }

  importSubmitting.value = true;
  importErrorKey.value = null;
  importCommitted.value = null;
  try {
    importResult.value = await importCases({
      format: importFormat.value,
      content: importContent.value,
      dry_run: true,
    });
  } catch (error) {
    importErrorKey.value = errorKeyFor(error);
  } finally {
    importSubmitting.value = false;
  }
}

async function commitImport(): Promise<void> {
  if (importSubmitting.value || importFormat.value === null) return;
  const dryRun = importResult.value;
  if (dryRun === null || dryRun.valid === 0) return;

  importSubmitting.value = true;
  importErrorKey.value = null;
  try {
    importCommitted.value = await importCases({
      format: importFormat.value,
      content: importContent.value,
      dry_run: false,
      // Invalid rows were already surfaced by the dry run; commit the valid
      // ones instead of failing the whole batch.
      skip_invalid: dryRun.invalid > 0,
    });
    importResult.value = null;
    noticeKey.value = "page.cases.notices.imported";
    await load(true);
  } catch (error) {
    importErrorKey.value = errorKeyFor(error);
  } finally {
    importSubmitting.value = false;
  }
}

onMounted(() => {
  void load(true);
});
</script>

<template>
  <section class="cases-page">
    <PageHeader
      :title="t('page.cases.title')"
      :description="t('page.cases.subtitle')"
    >
      <template #actions>
        <AppButton variant="secondary" :disabled="loading" @click="load(true)">
          {{ t("page.cases.reload") }}
        </AppButton>
        <AppButton
          variant="secondary"
          :disabled="loading || exporting"
          @click="exportCases"
        >
          {{ exporting ? t("page.cases.exporting") : t("page.cases.export") }}
        </AppButton>
        <AppButton v-if="canWrite" variant="secondary" @click="openImport">
          {{ t("page.cases.import.open") }}
        </AppButton>
        <AppButton v-if="canWrite" @click="openCreate">
          {{ t("page.cases.create") }}
        </AppButton>
      </template>
    </PageHeader>

    <p class="cases-page__ai-hint">
      {{ t("page.cases.aiHint") }}
      <RouterLink class="case-link" :to="{ name: 'clusters' }">
        {{ t("page.cases.aiLink") }}
      </RouterLink>
    </p>

    <FilterBar
      v-model:search="variantKeyFilter"
      :active-count="activeFilters"
      :loading="loading"
      :search-placeholder="t('page.cases.filters.variantKeyPlaceholder')"
      :reset-label="t('page.cases.filters.reset')"
      @reset="resetFilters"
    >
      <form class="filters" @submit.prevent="applyFilters">
        <div class="field">
          <label for="cases-status">{{ t("page.cases.filters.status") }}</label>
          <select id="cases-status" v-model="statusFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.cases.filters.all") }}</option>
            <option v-for="status in CASE_STATUSES" :key="status" :value="status">
              {{ t(`case.status.${status}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cases-source">{{ t("page.cases.filters.source") }}</label>
          <select id="cases-source" v-model="sourceFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.cases.filters.all") }}</option>
            <option v-for="source in CASE_SOURCES" :key="source" :value="source">
              {{ t(`case.source.${source}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cases-severity">{{ t("page.cases.filters.severity") }}</label>
          <select id="cases-severity" v-model="severityFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.cases.filters.all") }}</option>
            <option v-for="severity in CASE_SEVERITIES" :key="severity" :value="severity">
              {{ t(`case.severity.${severity}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cases-signal">{{ t("page.cases.filters.signalType") }}</label>
          <select id="cases-signal" v-model="signalTypeFilter" class="ui-select" :disabled="loading">
            <option value="">{{ t("page.cases.filters.all") }}</option>
            <option v-for="signal in SIGNAL_TYPES" :key="signal" :value="signal">
              {{ t(`case.signalType.${signal}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="cases-cluster">{{ t("page.cases.filters.cluster") }}</label>
          <UiInput
            id="cases-cluster"
            v-model="clusterFilter"
            :placeholder="t('page.cases.filters.clusterPlaceholder')"
            :disabled="loading"
          />
        </div>
        <div class="field">
          <label for="cases-assignee">{{ t("page.cases.filters.assignee") }}</label>
          <UiInput
            id="cases-assignee"
            v-model="assigneeFilter"
            :placeholder="t('page.cases.filters.assigneePlaceholder')"
            :disabled="loading"
          />
        </div>
        <div class="filters__preset">
          <button
            type="button"
            class="preset-chip"
            :class="{ 'preset-chip--active': statusFilter === 'triaged' }"
            :aria-pressed="statusFilter === 'triaged'"
            :disabled="loading"
            @click="filterAwaitingAttribution"
          >
            {{ t("page.cases.filters.awaitingAttribution") }}
          </button>
        </div>
        <div class="filters__actions">
          <AppButton variant="secondary" :disabled="loading" @click="resetFilters">
            {{ t("page.cases.filters.reset") }}
          </AppButton>
          <AppButton type="submit" :disabled="loading">
            {{ t("page.cases.filters.apply") }}
          </AppButton>
        </div>
      </form>
    </FilterBar>

    <p v-if="errorKey" class="page-alert" role="alert">{{ t(errorKey) }}</p>
    <p v-if="noticeKey" class="page-notice" role="status">{{ t(noticeKey) }}</p>

    <div class="cases-table">
      <DataTable
        :columns="columns"
        :rows="rows"
        row-key="id"
        :loading="loading"
        :error="errorKey ? t(errorKey) : null"
        :empty-title="t('page.cases.empty')"
        :empty-description="t('page.cases.emptyHint')"
        :error-title="t('page.cases.errors.title')"
        :retry-label="t('common.retry')"
        @row-click="(row) => openCase(String(row.id))"
        @retry="load(true)"
      >
        <template #cell-query="{ row }">
          <RouterLink class="case-link" :to="{ name: 'case-detail', params: { id: row.id } }">
            {{ row.query }}
          </RouterLink>
        </template>
        <template #cell-status="{ row }">
          <UiBadge :tone="statusTone[row.status as CaseStatus]">
            {{ t(`case.status.${row.status}`) }}
          </UiBadge>
        </template>
        <template #cell-severity="{ row }">
          <UiBadge :tone="severityTone[row.severity as CaseSeverity]">
            {{ t(`case.severity.${row.severity}`) }}
          </UiBadge>
        </template>
        <template #cell-source="{ row }">
          {{ t(`case.source.${row.source}`) }}
        </template>
        <template #cell-signalType="{ row }">
          {{ row.signalType ? t(`case.signalType.${row.signalType}`) : "—" }}
        </template>
        <template #cell-affectedPv="{ row }">
          <span class="mono">{{ row.affectedPv ?? 0 }}</span>
        </template>
        <template #cell-clusterId="{ row }">
          <RouterLink
            v-if="row.clusterId"
            class="cluster-link"
            :to="{ name: 'cluster-detail', params: { id: row.clusterId } }"
          >
            {{ row.clusterId }}
          </RouterLink>
          <span v-else class="muted">—</span>
        </template>
        <template #cell-createdAt="{ value }">
          {{ formatDate(String(value)) }}
        </template>
      </DataTable>
    </div>

    <div v-if="nextCursor" class="load-more">
      <AppButton variant="secondary" :disabled="loading" @click="loadMore">
        {{ loading ? t("page.cases.loading") : t("page.cases.loadMore") }}
      </AppButton>
    </div>

    <Teleport to="body">
      <div v-if="createOpen" class="modal-backdrop" @click.self="closeCreate">
        <div class="modal" role="dialog" aria-modal="true" :aria-label="t('page.cases.createTitle')">
          <header class="modal__header">
            <h2>{{ t("page.cases.createTitle") }}</h2>
            <AppButton variant="ghost" @click="closeCreate">
              {{ t("page.cases.close") }}
            </AppButton>
          </header>

          <template v-if="dedupedCase">
            <p class="modal__subtitle">{{ t("page.cases.createSubtitle") }}</p>
            <p class="page-notice" role="status">
              {{ t("page.cases.deduped", { query: dedupedCase.query }) }}
            </p>
            <footer class="modal__footer">
              <AppButton variant="secondary" @click="closeCreate">
                {{ t("page.cases.stay") }}
              </AppButton>
              <AppButton @click="openCase(dedupedCase.id)">
                {{ t("page.cases.viewExisting") }}
              </AppButton>
            </footer>
          </template>

          <template v-else>
            <p class="modal__subtitle">{{ t("page.cases.createSubtitle") }}</p>

            <form class="create-form" @submit.prevent="submitCreate">
              <div class="field">
                <label for="case-query">{{ t("page.cases.form.query") }}</label>
                <UiInput
                  id="case-query"
                  v-model="createForm.query"
                  :placeholder="t('page.cases.form.queryPlaceholder')"
                  :disabled="createSubmitting"
                />
              </div>
              <div class="field">
                <label for="case-title">{{ t("page.cases.form.title") }}</label>
                <UiInput
                  id="case-title"
                  v-model="createForm.title"
                  :placeholder="t('page.cases.form.titlePlaceholder')"
                  :disabled="createSubmitting"
                />
              </div>
              <div class="field">
                <label for="case-description">{{ t("page.cases.form.description") }}</label>
                <textarea
                  id="case-description"
                  v-model="createForm.description"
                  class="ui-textarea"
                  :placeholder="t('page.cases.form.descriptionPlaceholder')"
                  :disabled="createSubmitting"
                  rows="3"
                />
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="case-severity">{{ t("page.cases.form.severity") }}</label>
                  <select
                    id="case-severity"
                    v-model="createForm.severity"
                    class="ui-select"
                    :disabled="createSubmitting"
                  >
                    <option v-for="severity in CASE_SEVERITIES" :key="severity" :value="severity">
                      {{ t(`case.severity.${severity}`) }}
                    </option>
                  </select>
                </div>
                <div class="field">
                  <label for="case-affected-pv">{{ t("page.cases.form.affectedPv") }}</label>
                  <UiInput
                    id="case-affected-pv"
                    v-model="createForm.affectedPv"
                    :placeholder="t('page.cases.form.affectedPvPlaceholder')"
                    :disabled="createSubmitting"
                  />
                </div>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="case-variant-key">{{ t("page.cases.form.variantKey") }}</label>
                  <UiInput
                    id="case-variant-key"
                    v-model="createForm.variantKey"
                    :placeholder="t('page.cases.form.variantKeyPlaceholder')"
                    :disabled="createSubmitting"
                  />
                </div>
                <div class="field">
                  <label for="case-experiment">{{ t("page.cases.form.experimentId") }}</label>
                  <UiInput
                    id="case-experiment"
                    v-model="createForm.experimentId"
                    :placeholder="t('page.cases.form.experimentIdPlaceholder')"
                    :disabled="createSubmitting"
                  />
                </div>
              </div>
              <div class="field">
                <label for="case-tags">{{ t("page.cases.form.symptomTags") }}</label>
                <UiInput
                  id="case-tags"
                  v-model="createForm.symptomTags"
                  :placeholder="t('page.cases.form.symptomTagsPlaceholder')"
                  :disabled="createSubmitting"
                />
              </div>

              <p v-if="createErrorKey" class="page-alert" role="alert">
                {{ t(createErrorKey) }}
              </p>

              <footer class="modal__footer">
                <AppButton variant="secondary" :disabled="createSubmitting" @click="closeCreate">
                  {{ t("page.cases.cancel") }}
                </AppButton>
                <AppButton
                  type="submit"
                  :disabled="createSubmitting || createForm.query.trim() === ''"
                >
                  {{ createSubmitting ? t("page.cases.creating") : t("page.cases.submitCreate") }}
                </AppButton>
              </footer>
            </form>
          </template>
        </div>
      </div>

      <div v-if="importOpen" class="drawer-backdrop" @click.self="closeImport">
        <aside class="drawer" role="dialog" aria-modal="true" :aria-label="t('page.cases.import.title')">
          <header class="drawer__header">
            <div>
              <h2>{{ t("page.cases.import.title") }}</h2>
              <p class="modal__subtitle">{{ t("page.cases.import.subtitle") }}</p>
            </div>
            <AppButton variant="ghost" @click="closeImport">
              {{ t("page.cases.close") }}
            </AppButton>
          </header>

          <div class="drawer__body">
            <label class="file-input">
              <span>{{ t("page.cases.import.file") }}</span>
              <input
                type="file"
                accept=".csv,.jsonl,.ndjson,text/csv,application/jsonl"
                :disabled="importSubmitting"
                @change="onImportFile"
              />
            </label>

            <p v-if="importFileName" class="admin-hint">
              {{
                t("page.cases.import.selected", {
                  name: importFileName,
                  format: importFormat?.toUpperCase() ?? "—",
                })
              }}
            </p>
            <p v-if="importFileErrorKey" class="page-alert" role="alert">
              {{ t(importFileErrorKey) }}
            </p>

            <pre v-if="importPreviewText" class="file-preview">{{ importPreviewText }}</pre>

            <div class="drawer__actions">
              <AppButton
                variant="secondary"
                :disabled="importSubmitting || importContent === ''"
                @click="runDryRun"
              >
                {{
                  importSubmitting
                    ? t("page.cases.import.running")
                    : t("page.cases.import.dryRun")
                }}
              </AppButton>
            </div>

            <p v-if="importErrorKey" class="page-alert" role="alert">
              {{ t(importErrorKey) }}
            </p>

            <div v-if="importResult && importSummary" class="import-result">
              <p class="page-notice" role="status">
                {{ t(importSummary.key, importSummary.params) }}
              </p>
              <table v-if="importResult.issues.length > 0" class="issues">
                <thead>
                  <tr>
                    <th>{{ t("page.cases.import.issues.line") }}</th>
                    <th>{{ t("page.cases.import.issues.field") }}</th>
                    <th>{{ t("page.cases.import.issues.message") }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(issue, index) in importResult.issues.slice(0, 20)" :key="index">
                    <td>{{ issue.line }}</td>
                    <td>{{ issue.field ?? "—" }}</td>
                    <td>{{ issue.message }}</td>
                  </tr>
                </tbody>
              </table>
              <table v-if="importResult.preview && importResult.preview.length > 0" class="issues">
                <thead>
                  <tr>
                    <th>{{ t("page.cases.import.preview.query") }}</th>
                    <th>{{ t("page.cases.import.preview.signal") }}</th>
                    <th>{{ t("page.cases.import.preview.severity") }}</th>
                    <th>{{ t("page.cases.import.preview.affectedPv") }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, index) in importResult.preview" :key="index">
                    <td>{{ row.query }}</td>
                    <td>{{ row.signal_type ?? "—" }}</td>
                    <td>{{ row.severity ?? "—" }}</td>
                    <td>{{ row.affected_pv ?? 0 }}</td>
                  </tr>
                </tbody>
              </table>
              <div class="drawer__actions">
                <AppButton
                  :disabled="importSubmitting || importResult.valid === 0"
                  @click="commitImport"
                >
                  {{
                    importSubmitting
                      ? t("page.cases.import.committing")
                      : t("page.cases.import.commit")
                  }}
                </AppButton>
              </div>
            </div>

            <div v-if="importCommitted && committedSummary" class="import-result">
              <p class="page-notice" role="status">
                {{ t(committedSummary.key, committedSummary.params) }}
              </p>
              <div class="drawer__actions">
                <AppButton variant="secondary" @click="closeImport">
                  {{ t("page.cases.import.done") }}
                </AppButton>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.cases-page {
  display: grid;
  gap: 1rem;
}

.cases-page__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.cases-page__title {
  margin: 0;
  font-size: 1.25rem;
}

.cases-page__subtitle {
  margin: 0.35rem 0 0;
  color: var(--fg-muted);
  font-size: 0.9rem;
}

.cases-page__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.page-alert {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  color: var(--danger);
  font-size: 0.85rem;
  line-height: 1.4;
}

.page-notice {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
  color: var(--fg);
  font-size: 0.85rem;
  line-height: 1.4;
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

.ui-select:focus-visible,
.ui-textarea:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
  border-color: var(--accent);
}

.ui-select:disabled,
.ui-textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.filters__actions {
  display: flex;
  gap: 0.5rem;
}

.filters__preset {
  display: flex;
  align-items: flex-end;
}

.preset-chip {
  min-height: 2.25rem;
  padding: 0 0.85rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--fg-muted);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}

.preset-chip:hover:not(:disabled) {
  color: var(--fg);
}

.preset-chip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.preset-chip--active {
  border-color: transparent;
  background: var(--accent-fill);
  color: var(--on-accent);
}

.preset-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.cases-table :deep(.ui-table tbody tr) {
  cursor: pointer;
}

.case-link {
  color: var(--fg);
  font-weight: 600;
  text-decoration: none;
}

.case-link:hover {
  color: var(--accent);
  text-decoration: underline;
}

.cluster-link {
  color: var(--accent);
  font-size: 0.82rem;
  text-decoration: none;
}

.mono {
  font-family: var(--font-mono);
}

.muted {
  color: var(--fg-muted);
}

.load-more {
  display: flex;
  justify-content: center;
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
  width: min(560px, 100%);
  max-height: calc(100vh - 2rem);
  overflow-y: auto;
  padding: 1.25rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: 0 18px 50px rgb(0 0 0 / 45%);
}

.modal__header,
.drawer__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.modal__header h2,
.drawer__header h2 {
  margin: 0;
  font-size: 1.1rem;
}

.modal__subtitle {
  margin: 0.5rem 0 1rem;
  color: var(--fg-muted);
  font-size: 0.9rem;
  line-height: 1.5;
}

.modal__footer,
.drawer__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}

.create-form {
  display: grid;
  gap: 0.9rem;
}

.form-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 0.75rem;
}

.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  justify-content: flex-end;
  background: rgb(0 0 0 / 45%);
}

.drawer {
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  height: 100%;
  padding: 1.25rem;
  border-left: 1px solid var(--border);
  background: var(--surface);
  box-shadow: -18px 0 50px rgb(0 0 0 / 35%);
}

.drawer__body {
  overflow-y: auto;
  padding-top: 1rem;
}

.file-input {
  display: grid;
  gap: 0.35rem;
  color: var(--fg-muted);
  font-size: 0.85rem;
}

.admin-hint {
  margin: 0.5rem 0 0;
  color: var(--fg-muted);
  font-size: 0.85rem;
  line-height: 1.5;
}

.file-preview {
  max-height: 10rem;
  overflow: auto;
  margin: 0.75rem 0 0;
  padding: 0.65rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  white-space: pre-wrap;
}

.import-result {
  display: grid;
  gap: 0.75rem;
  margin-top: 1rem;
}

.issues {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
}

.issues th,
.issues td {
  padding: 0.35rem 0.4rem;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
.cases-page__ai-hint {
  margin: 0 0 0.9rem;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--accent-soft);
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent-on-tint);
  font-size: 0.82rem;
}

.cases-page__ai-hint a {
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
