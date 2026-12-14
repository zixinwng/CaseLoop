<script setup lang="ts">
defineProps<{
  title: string;
  description?: string;
  breadcrumbs?: { label: string; to?: string }[];
}>();
</script>

<template>
  <header class="page-header">
    <nav v-if="breadcrumbs && breadcrumbs.length > 0" class="page-header__crumbs" aria-label="breadcrumb">
      <template v-for="(crumb, index) in breadcrumbs" :key="crumb.label">
        <RouterLink v-if="crumb.to" :to="crumb.to">{{ crumb.label }}</RouterLink>
        <span v-else>{{ crumb.label }}</span>
        <span v-if="index < breadcrumbs.length - 1" class="page-header__sep" aria-hidden="true">/</span>
      </template>
    </nav>
    <div class="page-header__row">
      <div class="page-header__main">
        <h1 class="page-header__title">{{ title }}</h1>
        <p v-if="description" class="page-header__description">{{ description }}</p>
        <slot name="meta" />
      </div>
      <div v-if="$slots.actions" class="page-header__actions">
        <slot name="actions" />
      </div>
    </div>
  </header>
</template>

<style scoped>
.page-header {
  display: grid;
  gap: 0.35rem;
  margin-bottom: 1.25rem;
}

.page-header__crumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  color: var(--text-muted);
  font-size: 0.78rem;
}

.page-header__crumbs a {
  color: var(--text-muted);
}

.page-header__crumbs a:hover {
  color: var(--accent);
}

.page-header__sep {
  color: var(--text-faint);
}

.page-header__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.page-header__main {
  display: grid;
  gap: 0.3rem;
  min-width: 0;
}

.page-header__title {
  margin: 0;
  font-size: 1.4rem;
  font-weight: 700;
  letter-spacing: -0.015em;
}

.page-header__description {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.88rem;
  line-height: 1.55;
  max-width: 68ch;
}

.page-header__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
}

@media (max-width: 639px) {
  .page-header__row {
    flex-direction: column;
  }

  .page-header__actions {
    width: 100%;
    justify-content: flex-start;
  }
}
</style>
