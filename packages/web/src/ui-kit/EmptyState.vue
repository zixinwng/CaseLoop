<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    title: string;
    description?: string;
    testId?: string;
  }>(),
  {
    testId: "empty-state",
  },
);
</script>

<template>
  <div class="sl-state" role="status" :data-test="props.testId">
    <p class="sl-state__title">{{ props.title }}</p>
    <p v-if="props.description" class="sl-state__description">
      {{ props.description }}
    </p>
    <div v-if="$slots.actions || $slots.default" class="sl-state__actions">
      <slot name="actions">
        <slot />
      </slot>
    </div>
  </div>
</template>
