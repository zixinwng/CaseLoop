<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?:
      | "primary"
      | "secondary"
      | "ghost"
      | "danger"
      | "danger-ghost";
    size?: "sm" | "md";
    loading?: boolean;
    disabled?: boolean;
    type?: "button" | "submit" | "reset";
  }>(),
  {
    variant: "primary",
    size: "md",
    loading: false,
    disabled: false,
    type: "button",
  },
);
</script>

<template>
  <button
    :type="type"
    class="app-button"
    :class="[`app-button--${variant}`, `app-button--${size}`]"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
  >
    <span v-if="loading" class="app-button__spinner" aria-hidden="true" />
    <slot />
  </button>
</template>

<style scoped>
.app-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  min-height: var(--tap-primary);
  padding: 0 0.9rem;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font: inherit;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color var(--motion),
    border-color var(--motion),
    color var(--motion);
}

.app-button--sm {
  min-height: var(--tap-min);
  padding: 0 0.7rem;
  font-size: 0.82rem;
}

.app-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.app-button:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.app-button--primary {
  background: var(--accent-fill);
  color: var(--on-accent);
}

.app-button--primary:hover:not(:disabled) {
  background: var(--accent-fill-hover);
}

.app-button--secondary {
  background: var(--surface);
  border-color: var(--line);
  color: var(--text);
}

.app-button--secondary:hover:not(:disabled) {
  background: var(--surface-hover);
}

.app-button--ghost {
  background: transparent;
  color: var(--text);
}

.app-button--ghost:hover:not(:disabled) {
  background: var(--surface-hover);
}

.app-button--danger {
  background: var(--danger-fill);
  color: var(--on-danger);
}

.app-button--danger:hover:not(:disabled) {
  filter: brightness(1.06);
}

.app-button--danger-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--danger);
}

.app-button--danger-ghost:hover:not(:disabled) {
  background: var(--danger-soft);
}

.app-button__spinner {
  width: 0.75rem;
  height: 0.75rem;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: app-button-spin 0.7s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .app-button__spinner {
    animation-duration: 1.6s;
  }
}

@keyframes app-button-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
