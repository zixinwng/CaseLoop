<script setup lang="ts">
import { ref } from "vue";

withDefaults(
  defineProps<{
    search?: string;
    activeCount?: number;
    loading?: boolean;
    searchPlaceholder?: string;
    resetLabel?: string;
  }>(),
  {
    search: "",
    activeCount: 0,
    loading: false,
    searchPlaceholder: "搜索",
    resetLabel: "重置",
  },
);

const emit = defineEmits<{
  "update:search": [value: string];
  reset: [];
}>();

const open = ref(false);
</script>

<template>
  <section class="filter-bar" :class="{ 'filter-bar--open': open }">
    <div class="filter-bar__row">
      <input
        class="filter-bar__search"
        type="search"
        :value="search"
        :placeholder="searchPlaceholder"
        :aria-label="searchPlaceholder"
        @input="emit('update:search', ($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        class="filter-bar__toggle"
        :aria-expanded="open"
        @click="open = !open"
      >
        筛选<span v-if="activeCount > 0" class="filter-bar__count">{{ activeCount }}</span>
      </button>
      <div class="filter-bar__controls">
        <slot />
      </div>
      <button
        type="button"
        class="filter-bar__reset"
        :disabled="loading"
        @click="emit('reset')"
      >
        {{ resetLabel }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.filter-bar {
  margin-bottom: 1rem;
}

.filter-bar__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.filter-bar__search {
  min-width: 220px;
  flex: 1 1 240px;
  min-height: var(--tap-min);
  padding: 0 0.7rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
}

.filter-bar__search:focus-visible,
.filter-bar__toggle:focus-visible,
.filter-bar__reset:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

.filter-bar__toggle {
  display: none;
  min-height: var(--tap-min);
  padding: 0 0.7rem;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-weight: 600;
}

.filter-bar__count {
  margin-left: 0.3rem;
  padding: 0 0.35rem;
  border-radius: var(--radius-full);
  background: var(--accent-soft);
  color: var(--accent-on-tint);
  font-size: 0.72rem;
}

.filter-bar__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.filter-bar__reset {
  min-height: var(--tap-min);
  padding: 0 0.7rem;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.filter-bar__reset:hover {
  background: var(--surface-hover);
  color: var(--text);
}

@media (max-width: 639px) {
  .filter-bar__toggle {
    display: inline-flex;
    align-items: center;
  }

  .filter-bar__controls {
    display: none;
    width: 100%;
  }

  .filter-bar--open .filter-bar__controls {
    display: flex;
  }
}
</style>
