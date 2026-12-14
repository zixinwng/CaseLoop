<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import type { StatusTone } from "./types";

const props = withDefaults(
  defineProps<{
    label?: string;
    tone?: StatusTone;
  }>(),
  {
    tone: "neutral",
  },
);
</script>

<template>
  <span class="sl-badge" :class="`sl-badge--${props.tone}`">
    <span class="sl-badge__dot" aria-hidden="true" />
    <span><slot>{{ props.label }}</slot></span>
  </span>
</template>
