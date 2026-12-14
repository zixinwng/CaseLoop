<script setup lang="ts">
withDefaults(
  defineProps<{
    rows?: number;
    variant?: "table" | "card" | "text";
  }>(),
  { rows: 4, variant: "table" },
);
</script>

<template>
  <div class="app-skeleton" :class="`app-skeleton--${variant}`" aria-hidden="true">
    <div v-for="row in rows" :key="row" class="app-skeleton__row">
      <span class="app-skeleton__bone" />
      <span class="app-skeleton__bone app-skeleton__bone--short" />
    </div>
  </div>
</template>

<style scoped>
.app-skeleton {
  display: grid;
  gap: 0.6rem;
  padding: 0.9rem 1rem;
}

.app-skeleton__row {
  display: flex;
  gap: 0.75rem;
}

.app-skeleton__bone {
  display: block;
  height: 0.8rem;
  flex: 1;
  border-radius: var(--radius-xs);
  background: var(--surface-hover);
  animation: app-skeleton-pulse 1.2s ease-in-out infinite;
}

.app-skeleton__bone--short {
  flex: 0 0 22%;
}

.app-skeleton--card .app-skeleton__row {
  flex-direction: column;
  padding: 0.8rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
}

.app-skeleton--text .app-skeleton__bone {
  height: 0.7rem;
}

@media (prefers-reduced-motion: reduce) {
  .app-skeleton__bone {
    animation: none;
  }
}

@keyframes app-skeleton-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}
</style>
