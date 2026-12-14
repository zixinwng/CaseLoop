<script setup lang="ts">
withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });
</script>

<template>
  <span class="brand-lockup" :class="{ 'brand-lockup--compact': compact }">
    <svg
      class="brand-lockup__mark"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" stroke="currentColor" stroke-width="1.6" />
      <path d="M8 12.2 11 15l5-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <span v-if="!compact" class="brand-lockup__word">CaseLoop</span>
  </span>
</template>

<style scoped>
.brand-lockup {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  color: var(--text);
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.brand-lockup__mark {
  width: 24px;
  height: 24px;
  color: var(--accent);
}

.brand-lockup--compact .brand-lockup__mark {
  width: 22px;
  height: 22px;
}
</style>
