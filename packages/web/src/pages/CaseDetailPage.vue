<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute } from "vue-router";
import { apiAction } from "../api/actions";
import { ApiError } from "../api/client";
import UiBadge from "../ui/UiBadge.vue";
import UiButton from "../ui/UiButton.vue";
import UiCard from "../ui/UiCard.vue";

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
  status: "proposed" | "confirmed" | "rejected";
  proposedBy: "human" | "agent";
  createdAt: string;
}

interface CaseDetail {
  id: string;
  query: string;
  title: string | null;
  description: string | null;
  source: CaseSource;
  status: CaseStatus;
  severity: CaseSeverity;
  assigneeId: string | null;
  clusterId: string | null;
  affectedPv: number;
  occurrenceCount: number;
  symptomTags: string[];
  reasons: string[];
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

const caseData = ref<CaseDetail | null>(null);
const loading = ref(false);
const errorKey = ref<string | null>(null);
const busy = ref<CaseStatus | null>(null);
const noticeKey = ref<string | null>(null);

const caseId = computed(() => String(route.params.id ?? ""));
const canMutate = ref(true);
const transitions = computed(() => caseData.value?.allowedTransitions ?? []);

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
    caseData.value = await apiAction<CaseDetail>("case.get", {
      id: caseId.value,
    });
    canMutate.value = true;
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

async function transitionTo(to: CaseStatus): Promise<void> {
  if (caseData.value === null || busy.value !== null) return;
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
      </div>
    </header>

    <p v-if="!canMutate" class="case-detail__hint">
      {{ t("page.caseDetail.readOnlyHint") }}
    </p>
    <p v-if="loading && caseData === null" class="case-detail__hint">
      {{ t("page.caseDetail.loading") }}
    </p>
    <p v-if="errorKey" class="page-alert" role="alert">{{ t(errorKey) }}</p>
    <p v-if="noticeKey" class="page-alert" role="status">{{ t(noticeKey) }}</p>

    <template v-if="caseData">
      <UiCard>
        <dl class="case-detail__meta">
          <div>
            <dt>{{ t("page.caseDetail.header.source") }}</dt>
            <dd>{{ t(`case.source.${caseData.source}`) }}</dd>
          </div>
          <div>
            <dt>{{ t("page.caseDetail.header.assignee") }}</dt>
            <dd>{{ caseData.assigneeId ?? t("page.caseDetail.header.unassigned") }}</dd>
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
      </UiCard>

      <div class="case-detail__grid">
        <UiCard :title="t('page.caseDetail.sections.transitions')">
          <p class="case-detail__hint">{{ t("page.caseDetail.transitions.hint") }}</p>
          <div v-if="transitions.length > 0" class="case-detail__actions">
            <UiButton
              v-for="to in transitions"
              :key="to"
              :disabled="!canMutate || busy !== null"
              @click="transitionTo(to)"
            >
              {{
                busy === to
                  ? t("page.caseDetail.transitions.pending")
                  : t("page.caseDetail.transitions.button", {
                      status: t(`case.status.${to}`),
                    })
              }}
            </UiButton>
          </div>
          <p v-else class="case-detail__hint">
            {{ t("page.caseDetail.transitions.empty") }}
          </p>
        </UiCard>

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
          </template>
        </UiCard>
      </div>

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
  color: var(--color-muted, #6b7280);
}

.case-detail__title {
  margin: 0.25rem 0 0;
  font-size: 1.4rem;
}

.case-detail__query {
  margin: 0.25rem 0 0;
  color: var(--color-muted, #6b7280);
}

.case-detail__badges,
.case-detail__actions,
.case-detail__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.case-detail__tags {
  padding: 0;
  margin: 0.75rem 0 0;
  list-style: none;
}

.case-detail__grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
}

.case-detail__meta {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  margin: 0;
}

.case-detail__meta dt {
  font-size: 0.75rem;
  color: var(--color-muted, #6b7280);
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
  color: var(--color-muted, #6b7280);
}

.case-detail__attribution {
  margin: 0.25rem 0 0;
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
  color: var(--color-muted, #6b7280);
}
</style>
