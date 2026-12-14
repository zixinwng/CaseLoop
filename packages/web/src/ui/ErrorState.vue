<script setup lang="ts">
import { ErrorState as SharedErrorState } from "../ui-kit";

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
  <SharedErrorState
    :title="title"
    :description="message"
    :retry-label="retryLabel"
    @retry="$emit('retry')"
  >
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
  </SharedErrorState>
</template>
