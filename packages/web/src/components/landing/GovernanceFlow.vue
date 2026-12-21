<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

type FlowDetail = { label: string; value: string; meta: string };
type FlowStep = {
  key: string;
  title: string;
  desc: string;
  status: string;
  panelTitle: string;
  panelDesc: string;
  details: FlowDetail[];
  summaryLabel: string;
  summaryValue: string;
  summaryNote: string;
};

const { t, tm } = useI18n();
const active = ref(0);
const steps = tm("page.landing.how.steps") as FlowStep[];
const current = computed(() => steps[active.value]!);

function selectStep(index: number): void {
  active.value = index;
}
</script>

<template>
  <div class="flow-console">
    <p class="flow-sample">{{ t("page.landing.how.sample") }}</p>

    <div class="flow-shell">
      <div class="flow-rail" role="tablist" :aria-label="t('page.landing.how.tabsAria')">
        <button
          v-for="(step, index) in steps"
          :id="`flow-tab-${step.key}`"
          :key="step.key"
          class="flow-tab"
          :class="{ 'is-active': active === index }"
          type="button"
          role="tab"
          :aria-selected="active === index"
          :aria-controls="`flow-panel-${step.key}`"
          @click="selectStep(index)"
        >
          <span class="flow-tab-num">0{{ index + 1 }}</span>
          <span class="flow-tab-title">{{ step.title }}</span>
          <span class="flow-tab-desc">{{ step.desc }}</span>
        </button>
      </div>

      <div class="flow-main">
        <header class="flow-main-head">
          <span class="flow-main-step">
            {{ t("page.landing.how.stepLabel", { current: String(active + 1).padStart(2, "0") }) }}
          </span>
          <span class="flow-main-status">
            <span class="flow-status-dot" aria-hidden="true" />
            {{ current.status }}
          </span>
        </header>

        <div
          v-for="(step, index) in steps"
          v-show="active === index"
          :id="`flow-panel-${step.key}`"
          :key="step.key"
          class="flow-panel"
          role="tabpanel"
          :aria-labelledby="`flow-tab-${step.key}`"
        >
          <div class="flow-panel-heading">
            <h3>{{ step.panelTitle }}</h3>
            <p>{{ step.panelDesc }}</p>
          </div>

          <ul class="flow-details">
            <li v-for="detail in step.details" :key="detail.label" class="flow-detail">
              <span class="flow-detail-name">{{ detail.label }}</span>
              <span class="flow-detail-value">{{ detail.value }}</span>
              <span class="flow-detail-meta">{{ detail.meta }}</span>
            </li>
          </ul>

          <div class="flow-summary">
            <div>
              <span class="flow-label">{{ step.summaryLabel }}</span>
              <strong>{{ step.summaryValue }}</strong>
              <span class="flow-summary-note">{{ step.summaryNote }}</span>
            </div>
            <button
              v-if="active < steps.length - 1"
              class="flow-next"
              type="button"
              @click="selectStep(active + 1)"
            >
              {{ t("page.landing.how.next") }}
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
              </svg>
            </button>
            <a v-else class="flow-report" href="#results">
              {{ t("page.landing.how.report") }}
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
              </svg>
            </a>
          </div>
          <p v-if="active < steps.length - 1" class="flow-next-note">
            {{ t("page.landing.how.nextNote") }}
          </p>
        </div>

        <p class="flow-live" aria-live="polite">
          {{ t("page.landing.how.currentPrefix") }}：{{ current.title }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.flow-console {
  min-width: 0;
}

.flow-sample {
  margin: 0 0 10px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 12px;
  text-align: right;
}

.flow-shell {
  display: grid;
  grid-template-columns: 252px minmax(0, 1fr);
  min-height: 430px;
  overflow: hidden;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.flow-rail {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--line);
  background: color-mix(in srgb, var(--surface-raised) 55%, var(--surface));
}

.flow-tab {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 4px 10px;
  width: 100%;
  padding: 18px 16px;
  border: 0;
  border-left: 2px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background var(--motion),
    color var(--motion),
    border-color var(--motion);
}

.flow-tab + .flow-tab {
  border-top: 1px solid var(--line);
}

.flow-tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.flow-tab.is-active {
  border-left-color: var(--accent);
  background: var(--surface);
  color: var(--text);
}

.flow-tab:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.flow-tab-num {
  grid-row: 1 / span 2;
  padding-top: 2px;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.flow-tab.is-active .flow-tab-num {
  color: var(--accent);
}

.flow-tab-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
}

.flow-tab-desc {
  grid-column: 2;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.55;
}

.flow-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 22px 24px 18px;
}

.flow-main-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}

.flow-main-step,
.flow-main-status {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.flow-main-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
}

.flow-status-dot {
  width: 5px;
  height: 5px;
  background: var(--success);
}

.flow-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding-top: 20px;
}

.flow-panel-heading h3 {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.flow-panel-heading p {
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.6;
}

.flow-details {
  display: flex;
  flex-direction: column;
  margin: 20px 0 0;
  padding: 0;
  border: 1px solid var(--line);
  list-style: none;
}

.flow-detail {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 0 14px;
  background: var(--bg);
  font-size: 13px;
}

.flow-detail + .flow-detail {
  border-top: 1px solid var(--line);
}

.flow-detail-name {
  color: var(--text);
  font-weight: 600;
}

.flow-detail-value {
  color: var(--text-muted);
}

.flow-detail-meta {
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 11px;
  text-align: right;
}

.flow-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: auto;
  padding-top: 20px;
}

.flow-summary > div {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.flow-label {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
}

.flow-summary strong {
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.flow-summary-note,
.flow-next-note {
  color: var(--text-faint);
  font-size: 11px;
}

.flow-next-note {
  margin: 8px 0 0;
  text-align: right;
}

.flow-next {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  padding: 0 16px;
  border: 1px solid var(--accent-fill);
  border-radius: var(--radius-sm);
  background: var(--accent-fill);
  color: var(--on-accent);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background var(--motion),
    border-color var(--motion);
}

.flow-next:hover {
  border-color: var(--accent-fill-hover);
  background: var(--accent-fill-hover);
}

.flow-next:focus-visible,
.flow-report:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}

.flow-report {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--accent);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
}

.flow-report:hover {
  color: var(--accent-strong);
}

.flow-live {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

@media (max-width: 959px) {
  .flow-shell {
    grid-template-columns: minmax(0, 1fr);
    min-height: 0;
  }

  .flow-rail {
    flex-direction: row;
    border-right: 0;
    border-bottom: 1px solid var(--line);
  }

  .flow-tab {
    grid-template-columns: 22px minmax(0, 1fr);
    flex: 1;
    padding: 14px 12px;
    border-left: 0;
    border-bottom: 2px solid transparent;
  }

  .flow-tab + .flow-tab {
    border-top: 0;
    border-left: 1px solid var(--line);
  }

  .flow-tab.is-active {
    border-bottom-color: var(--accent);
  }

  .flow-tab-desc {
    display: none;
  }
}

@media (max-width: 639px) {
  .flow-tab {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    padding: 12px 8px;
  }

  .flow-tab-num {
    grid-row: auto;
    font-size: 10px;
  }

  .flow-tab-title {
    font-size: 12px;
  }

  .flow-main {
    padding: 16px 14px;
  }

  .flow-main-head {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }

  .flow-panel-heading h3 {
    font-size: 18px;
  }

  .flow-detail {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 5px 10px;
    padding: 10px 12px;
  }

  .flow-detail-value {
    grid-column: 1 / -1;
    grid-row: 2;
    font-size: 12px;
  }

  .flow-detail-meta {
    grid-column: 2;
    grid-row: 1;
  }

  .flow-summary {
    align-items: flex-start;
    flex-direction: column;
    margin-top: 20px;
  }

  .flow-next {
    width: 100%;
  }

  .flow-next-note {
    text-align: left;
  }
}

@media (prefers-reduced-motion: reduce) {
  .flow-tab,
  .flow-next {
    transition: none;
  }
}
</style>
