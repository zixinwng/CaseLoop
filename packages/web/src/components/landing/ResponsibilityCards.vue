<script setup lang="ts">
import { useI18n } from "vue-i18n";

type Responsibility = {
  title: string;
  need: string;
  system: string;
  human: string;
};

const { t, tm } = useI18n();
const rows = tm("page.landing.responsibilities.rows") as Responsibility[];
</script>

<template>
  <div>
    <div class="responsibility-grid">
      <article v-for="row in rows" :key="row.title" class="responsibility-card">
        <header class="responsibility-head">
          <h3>{{ row.title }}</h3>
        </header>
        <p class="responsibility-need">{{ row.need }}</p>
        <dl class="responsibility-facts">
          <div>
            <dt>{{ t("page.landing.responsibilities.systemLabel") }}</dt>
            <dd>{{ row.system }}</dd>
          </div>
          <div>
            <dt>{{ t("page.landing.responsibilities.humanLabel") }}</dt>
            <dd>{{ row.human }}</dd>
          </div>
        </dl>
      </article>
    </div>
    <p class="responsibility-note">{{ t("page.landing.responsibilities.foot") }}</p>
  </div>
</template>

<style scoped>
.responsibility-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.responsibility-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.responsibility-card:nth-child(2) {
  border-top: 2px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 4%, var(--surface));
}

.responsibility-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.responsibility-head h3 {
  margin: 0;
  color: var(--text);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.025em;
}

.responsibility-need {
  margin: 6px 0 20px;
  color: var(--text-faint);
  font-size: 13px;
  line-height: 1.5;
}

.responsibility-facts {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.responsibility-facts > div {
  display: grid;
  grid-template-columns: 74px minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
}

.responsibility-facts dt {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.responsibility-facts dd {
  margin: 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.6;
}

.responsibility-facts > div:last-child dd {
  color: var(--text);
  font-weight: 500;
}

.responsibility-note {
  margin: 18px 0 0;
  color: var(--text-faint);
  font-size: 12px;
  text-align: right;
}

@media (max-width: 959px) {
  .responsibility-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 639px) {
  .responsibility-facts > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 3px;
  }

  .responsibility-note {
    text-align: left;
  }
}
</style>
