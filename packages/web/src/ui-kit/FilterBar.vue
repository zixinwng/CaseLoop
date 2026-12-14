<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import { COMMON_UI_COPY } from "./copy";

const props = withDefaults(
  defineProps<{
    appliedCount?: number;
    resetLabel?: string;
  }>(),
  {
    appliedCount: 0,
    resetLabel: COMMON_UI_COPY.reset,
  },
);

const emit = defineEmits<{
  reset: [];
}>();
</script>

<template>
  <div class="sl-filter-bar">
    <div class="sl-filter-bar__fields">
      <slot />
    </div>

    <div v-if="$slots.actions || props.appliedCount > 0" class="sl-filter-bar__actions">
      <slot name="actions" />
      <button
        v-if="props.appliedCount > 0"
        type="button"
        class="sl-filter-bar__reset"
        data-test="filter-reset"
        @click="emit('reset')"
      >
        {{ props.resetLabel }}
      </button>
    </div>
  </div>
</template>
