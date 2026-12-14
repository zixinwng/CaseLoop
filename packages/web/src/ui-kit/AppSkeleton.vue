<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import { COMMON_UI_COPY } from "./copy";

const props = withDefaults(
  defineProps<{
    rows?: number;
    height?: number;
    variant?: "text" | "table" | "card";
    label?: string;
  }>(),
  {
    rows: 3,
    height: 14,
    variant: "text",
    label: COMMON_UI_COPY.loading,
  },
);
</script>

<template>
  <div class="sl-skeleton" role="status" :aria-label="props.label">
    <span class="sl-sr-only">{{ props.label }}</span>
    <template v-if="props.variant === 'card'">
      <div
        v-for="idx in props.rows"
        :key="idx"
        class="sl-skeleton__line sl-skeleton__card"
      />
    </template>
    <template v-else>
      <div
        v-for="idx in props.rows"
        :key="idx"
        class="sl-skeleton__line"
        :style="{ height: `${props.variant === 'table' ? Math.max(props.height, 28) : props.height}px` }"
      />
    </template>
  </div>
</template>
