<script setup lang="ts">
import { useI18n } from "vue-i18n";

type ResultMetric = { label: string; value: string; note: string };
type ResultRow = { query: string; signal: string; pv: string; source: string };

const { t, tm } = useI18n();
const metrics = tm("page.landing.results.metrics") as ResultMetric[];
const rows = tm("page.landing.results.rows") as ResultRow[];
</script>

<template>
  <div class="attribution-result" role="group" :aria-label="t('page.landing.results.aria')">
    <header class="ar-head">
      <span class="ar-cluster">{{ t("page.landing.results.clusterLabel") }}</span>
      <span class="ar-badge">{{ t("page.landing.results.sample") }}</span>
    </header>

    <dl class="ar-overall">
      <div v-for="metric in metrics" :key="metric.label" class="ar-metric">
        <dt>{{ metric.label }}</dt>
        <dd class="ar-value">{{ metric.value }}</dd>
        <dd class="ar-note">{{ metric.note }}</dd>
      </div>
    </dl>

    <div class="ar-analysis">
      <section>
        <span class="ar-label">{{ t("page.landing.results.rootCauseLabel") }}</span>
        <p>{{ t("page.landing.results.rootCause") }}</p>
      </section>
      <section class="ar-recommendation">
        <span class="ar-label">{{ t("page.landing.results.recommendationLabel") }}</span>
        <p>{{ t("page.landing.results.recommendation") }}</p>
      </section>
    </div>

    <div class="ar-table-wrap">
      <table class="ar-table">
        <caption class="ar-sr">{{ t("page.landing.results.tableCaption") }}</caption>
        <thead>
          <tr>
            <th scope="col">{{ t("page.landing.results.columns.query") }}</th>
            <th scope="col">{{ t("page.landing.results.columns.signal") }}</th>
            <th scope="col">{{ t("page.landing.results.columns.pv") }}</th>
            <th scope="col">{{ t("page.landing.results.columns.source") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.query">
            <th scope="row">{{ row.query }}</th>
            <td><span class="ar-signal">{{ row.signal }}</span></td>
            <td class="ar-number">{{ row.pv }}</td>
            <td>{{ row.source }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <p class="ar-foot">{{ t("page.landing.results.foot") }}</p>
  </div>
</template>

<style scoped>
.attribution-result {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.ar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 46px;
  padding: 0 18px;
  border-bottom: 1px solid var(--line);
}

.ar-cluster {
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.ar-badge {
  padding: 2px 6px;
  border: 1px solid var(--line);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: nowrap;
}

.ar-overall {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  margin: 0;
  background: var(--line);
}

.ar-metric {
  min-width: 0;
  padding: 20px 18px 18px;
  background: var(--surface);
}

.ar-metric dt {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 12px;
}

.ar-value {
  margin: 10px 0 0;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: clamp(30px, 3.2vw, 38px);
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.ar-note {
  margin: 8px 0 0;
  color: var(--text-faint);
  font-size: 12px;
}

.ar-analysis {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--line-strong);
}

.ar-analysis section {
  padding: 20px 18px;
}

.ar-recommendation {
  border-left: 1px solid var(--line);
  background: color-mix(in srgb, var(--accent) 4%, var(--surface));
}

.ar-label {
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
}

.ar-analysis p {
  margin: 9px 0 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.7;
}

.ar-table-wrap {
  overflow-x: auto;
  border-top: 1px solid var(--line-strong);
}

.ar-table {
  width: 100%;
  min-width: 560px;
  border-collapse: collapse;
  table-layout: fixed;
}

.ar-table th,
.ar-table td {
  padding: 12px 14px;
  text-align: left;
}

.ar-table thead th {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
}

.ar-table tbody th,
.ar-table tbody td {
  border-top: 1px solid var(--line);
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 400;
}

.ar-table tbody th {
  overflow: hidden;
  color: var(--text);
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ar-number {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.ar-signal {
  display: inline-flex;
  padding: 2px 7px;
  border: 1px solid var(--line);
  color: var(--text);
  font-size: 11px;
}

.ar-foot {
  margin: 0;
  padding: 12px 18px;
  border-top: 1px solid var(--line);
  color: var(--text-faint);
  font-size: 11px;
}

.ar-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

@media (max-width: 639px) {
  .ar-overall {
    grid-template-columns: minmax(0, 1fr);
  }

  .ar-metric {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px 12px;
    padding: 14px;
  }

  .ar-value {
    grid-row: 1 / span 2;
    grid-column: 2;
    margin: 0;
    font-size: 26px;
  }

  .ar-note {
    margin: 0;
  }

  .ar-analysis {
    grid-template-columns: minmax(0, 1fr);
  }

  .ar-recommendation {
    border-top: 1px solid var(--line);
    border-left: 0;
  }

  .ar-table {
    min-width: 0;
  }

  .ar-table th,
  .ar-table td {
    padding: 10px 7px;
  }

  .ar-table th:first-child {
    width: 35%;
  }

  .ar-table th:nth-child(2) {
    width: 22%;
  }

  .ar-table th:nth-child(3) {
    width: 18%;
  }

  .ar-table tbody th,
  .ar-table tbody td {
    font-size: 11px;
  }

  .ar-signal {
    padding: 2px 4px;
  }
}
</style>
