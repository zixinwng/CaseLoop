<script setup lang="ts">
import { useRouter } from "vue-router";
import { PageHeader as SharedPageHeader } from "../ui-kit";

const props = defineProps<{
  title: string;
  description?: string;
  breadcrumbs?: { label: string; to?: string }[];
}>();

const router = useRouter();
</script>

<template>
  <SharedPageHeader
    :title="props.title"
    :subtitle="props.description"
    :breadcrumbs="props.breadcrumbs"
    @navigate="(to) => router.push(to)"
  >
    <template v-if="$slots.meta" #meta>
      <slot name="meta" />
    </template>
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
  </SharedPageHeader>
</template>
