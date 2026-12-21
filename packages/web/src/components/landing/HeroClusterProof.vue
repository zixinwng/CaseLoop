<script setup lang="ts">
import { useI18n } from "vue-i18n";

type ProofRow = { rank: string; query: string; source: string; pv: string };
type ProofMetric = { label: string; value: string };

const { t, tm } = useI18n();
const tags = tm("page.landing.hero.preview.signalTags") as string[];
const rows = tm("page.landing.hero.preview.rows") as ProofRow[];
const metrics = tm("page.landing.hero.preview.metrics") as ProofMetric[];
</script>

<template>
  <aside class="cluster-proof" :aria-label="t('page.landing.hero.proofAria')">
    <header class="cp-head">
      <span class="cp-live" aria-hidden="true" />
      <span class="cp-head-label">{{ t("page.landing.hero.preview.label") }}</span>
      <span class="cp-sample">{{ t("page.landing.hero.preview.sample") }}</span>
    </header>

    <div class="cp-query">
      <span class="cp-query-kicker">{{ t("page.landing.hero.preview.queryLabel") }}</span>
      <ul class="cp-attrs" :aria-label="t('page.landing.hero.preview.queryLabel')">
        <li v-for="tag in tags" :key="tag">{{ tag }}</li>
      </ul>
      <h2 class="cp-query-text">{{ t("page.landing.hero.preview.title") }}</h2>
      <p class="cp-root">{{ t("page.landing.hero.preview.rootCause") }}</p>
    </div>

    <ol class="cp-rows">
      <li v-for="row in rows" :key="row.rank" class="cp-row">
        <span class="cp-rank" aria-hidden="true">{{ row.rank }}</span>
        <span class="cp-query-value">{{ row.query }}</span>
        <span class="cp-source">{{ row.source }}</span>
        <span class="cp-pv">{{ row.pv }}</span>
      </li>
    </ol>

    <div class="cp-recommendation">
      <span class="cp-recommendation-mark" aria-hidden="true" />
      <div>
        <span class="cp-recommendation-label">{{ t("page.landing.hero.preview.recommendationLabel") }}</span>
        <p>{{ t("page.landing.hero.preview.recommendation") }}</p>
      </div>
    </div>

    <footer class="cp-metrics">
      <div v-for="metric in metrics" :key="metric.label" class="cp-metric">
        <span class="cp-metric-label">{{ metric.label }}</span>
        <span class="cp-metric-value">{{ metric.value }}</span>
      </div>
    </footer>

    <div class="cp-foot">
      <span class="cp-foot-text">{{ t("page.landing.hero.preview.footer") }}</span>
      <a class="cp-foot-link" href="#results">
        {{ t("page.landing.hero.preview.link") }}
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
        </svg>
      </a>
    </div>
  </aside>
</template>

<style scoped>
.cluster-proof {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text);
}

.cp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  padding: 0 18px;
  border-bottom: 1px solid var(--line);
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.01em;
}

.cp-live {
  width: 6px;
  height: 6px;
  background: var(--warning);
}

.cp-head-label {
  color: var(--text-muted);
}

.cp-sample {
  margin-left: auto;
  padding: 2px 6px;
  border: 1px solid var(--line);
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}

.cp-query {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 8px 14px;
  padding: 20px 18px 18px;
  border-bottom: 1px solid var(--line);
}

.cp-query-kicker {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
}

.cp-attrs {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cp-attrs li {
  padding: 1px 6px;
  border: 1px solid var(--line);
  color: var(--text-faint);
  font-size: 10px;
  line-height: 1.6;
}

.cp-query-text {
  grid-column: 1 / -1;
  margin: 4px 0 0;
  color: var(--text);
  font-size: clamp(20px, 2vw, 25px);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.3;
}

.cp-root {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.6;
}

.cp-rows {
  margin: 0;
  padding: 0 18px;
  list-style: none;
}

.cp-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  border-bottom: 1px solid var(--line);
}

.cp-rank,
.cp-pv {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.cp-query-value {
  overflow: hidden;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cp-source {
  color: var(--accent);
  font-size: 11px;
  white-space: nowrap;
}

.cp-recommendation {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin: 12px 18px 0;
  padding: 10px;
  background: var(--bg);
}

.cp-recommendation-mark {
  flex-shrink: 0;
  width: 5px;
  height: 5px;
  margin-top: 6px;
  background: var(--accent);
}

.cp-recommendation-label {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
}

.cp-recommendation p {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.55;
}

.cp-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  margin: 14px 18px 0;
  background: var(--line);
}

.cp-metric {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 10px;
  background: var(--surface-raised);
}

.cp-metric-label {
  color: var(--text-faint);
  font-size: 11px;
}

.cp-metric-value {
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.05;
  font-variant-numeric: tabular-nums;
}

.cp-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--line);
}

.cp-foot-text {
  color: var(--text-faint);
  font-size: 11px;
}

.cp-foot-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
}

.cp-foot-link:hover {
  color: var(--accent-strong);
}

.cp-foot-link:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}

@media (max-width: 639px) {
  .cp-head,
  .cp-foot {
    padding-right: 14px;
    padding-left: 14px;
  }

  .cp-query {
    padding: 16px 14px 14px;
  }

  .cp-rows {
    padding: 0 14px;
  }

  .cp-row {
    grid-template-columns: 20px minmax(0, 1fr) auto;
    gap: 8px;
  }

  .cp-source {
    display: none;
  }

  .cp-recommendation,
  .cp-metrics {
    margin-right: 14px;
    margin-left: 14px;
  }

  .cp-metric-value {
    font-size: 20px;
  }

  .cp-foot-text {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cp-foot-link {
    transition: none;
  }
}
</style>
