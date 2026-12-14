<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { DEMO_NOTICE_COPY } from "./copy";

const props = withDefaults(
  defineProps<{
    title?: string;
    shortLabel?: string;
    body?: string;
    exitLabel?: string;
    exitHref?: string;
  }>(),
  {
    title: DEMO_NOTICE_COPY.title,
    shortLabel: DEMO_NOTICE_COPY.shortLabel,
    body: DEMO_NOTICE_COPY.body,
    exitLabel: DEMO_NOTICE_COPY.exitLabel,
    exitHref: "/",
  },
);

const emit = defineEmits<{
  exit: [];
}>();

const open = ref(false);
const rootRef = ref<HTMLElement | null>(null);

function toggle() {
  open.value = !open.value;
}

function close() {
  open.value = false;
}

function handleExit() {
  close();
  emit("exit");
}

function onDocumentClick(event: MouseEvent) {
  if (!open.value || !rootRef.value) return;
  if (!rootRef.value.contains(event.target as Node)) {
    close();
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && open.value) {
    close();
  }
}

onMounted(() => {
  document.addEventListener("click", onDocumentClick);
  document.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener("click", onDocumentClick);
  document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div ref="rootRef" class="sl-demo-chip" data-test="demo-status-chip">
    <button
      type="button"
      class="sl-demo-chip__trigger"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :title="props.body"
      data-test="demo-status-trigger"
      @click.stop="toggle"
    >
      <span class="sl-demo-chip__dot" aria-hidden="true" />
      <span class="sl-demo-chip__label-full">{{ props.title }}</span>
      <span class="sl-demo-chip__label-short">{{ props.shortLabel }}</span>
      <span class="sl-demo-chip__caret" aria-hidden="true">▾</span>
    </button>

    <div
      v-if="open"
      class="sl-demo-chip__popover"
      role="status"
      data-test="demo-status-popover"
    >
      <div class="sl-demo-chip__title">
        <span class="sl-demo-chip__dot" aria-hidden="true" />
        <span>{{ props.title }}</span>
      </div>
      <p class="sl-demo-chip__body">{{ props.body }}</p>
      <div class="sl-demo-chip__footer">
        <a
          class="sl-demo-chip__exit"
          :href="props.exitHref"
          data-test="demo-status-exit"
          @click.prevent="handleExit"
        >
          {{ props.exitLabel }}
        </a>
      </div>
    </div>
  </div>
</template>
