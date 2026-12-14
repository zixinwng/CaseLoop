<script setup lang="ts">
import { EmptyState as SharedEmptyState } from "../ui-kit";

defineProps<{
  title: string;
  description?: string;
}>();
</script>

<template>
  <SharedEmptyState :title="title" :description="description">
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
  </SharedEmptyState>
</template>
