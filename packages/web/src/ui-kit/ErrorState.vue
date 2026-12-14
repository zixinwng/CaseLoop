<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import { COMMON_UI_COPY } from "./copy";

const props = withDefaults(
  defineProps<{
    title?: string;
    description?: string;
    retryLabel?: string;
    showRetry?: boolean;
    testId?: string;
    retryTestId?: string;
  }>(),
  {
    title: "加载失败",
    retryLabel: COMMON_UI_COPY.retry,
    showRetry: true,
    testId: "error-state",
    retryTestId: "error-retry",
  },
);

const emit = defineEmits<{
  retry: [];
}>();
</script>

<template>
  <div class="sl-state sl-state--error" role="alert" :data-test="props.testId">
    <p class="sl-state__title">{{ props.title }}</p>
    <p v-if="props.description" class="sl-state__description">
      {{ props.description }}
    </p>
    <slot name="details" />
    <div v-if="$slots.actions || props.showRetry" class="sl-state__actions">
      <slot name="actions">
        <button
          v-if="props.showRetry"
          type="button"
          class="sl-state__retry"
          :data-test="props.retryTestId"
          @click="emit('retry')"
        >
          {{ props.retryLabel }}
        </button>
      </slot>
    </div>
  </div>
</template>
