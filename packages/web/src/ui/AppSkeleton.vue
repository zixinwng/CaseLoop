<script setup lang="ts">
import { AppSkeleton as SharedAppSkeleton } from "../ui-kit";

withDefaults(
  defineProps<{
    rows?: number;
    variant?: "table" | "card" | "text";
  }>(),
  { rows: 4, variant: "table" },
);
</script>

<template>
  <SharedAppSkeleton :rows="rows" :variant="variant" />
</template>
