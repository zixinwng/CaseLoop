<script setup lang="ts">
defineProps<{
  title: string;
  description?: string;
}>();
</script>

<template>
  <div class="empty-state" role="status">
    <svg class="empty-state__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" stroke-width="1.4" />
      <path d="M7 10h10M7 14h6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
    </svg>
    <p class="empty-state__title">{{ title }}</p>
    <p v-if="description" class="empty-state__description">{{ description }}</p>
    <div v-if="$slots.actions" class="empty-state__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.empty-state {
  display: grid;
  justify-items: center;
  gap: 0.4rem;
  padding: 2rem 1rem;
  color: var(--text-muted);
  text-align: center;
}

.empty-state__icon {
  width: 30px;
  height: 30px;
  color: var(--text-faint);
}

.empty-state__title {
  margin: 0;
  color: var(--text);
  font-weight: 600;
}

.empty-state__description {
  margin: 0;
  max-width: 42ch;
  font-size: 0.85rem;
  line-height: 1.55;
}

.empty-state__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.4rem;
}
</style>
