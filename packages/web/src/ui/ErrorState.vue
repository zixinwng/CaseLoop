<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string;
    message?: string;
    retryLabel?: string;
  }>(),
  { retryLabel: "重试" },
);
defineEmits<{ retry: [] }>();
</script>

<template>
  <div class="error-state" role="alert">
    <svg class="error-state__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.5" />
      <path d="M12 7.5v5.2M12 16.3v.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </svg>
    <div>
      <p class="error-state__title">{{ title }}</p>
      <p v-if="message" class="error-state__message">{{ message }}</p>
    </div>
    <slot name="actions">
      <button type="button" class="error-state__retry" @click="$emit('retry')">
        {{ retryLabel }}
      </button>
    </slot>
  </div>
</template>

<style scoped>
.error-state {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.9rem 1rem;
  border: 1px solid var(--danger-soft);
  border-radius: var(--radius-md);
  background: var(--danger-soft);
  color: var(--danger-on-tint);
}

.error-state__icon {
  flex: none;
  width: 22px;
  height: 22px;
}

.error-state__title {
  margin: 0;
  font-weight: 600;
}

.error-state__message {
  margin: 0.15rem 0 0;
  font-size: 0.82rem;
}

.error-state__retry {
  margin-left: auto;
  padding: 0.35rem 0.7rem;
  border: 1px solid currentColor;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}

.error-state__retry:hover {
  background: var(--danger-soft);
}
</style>
