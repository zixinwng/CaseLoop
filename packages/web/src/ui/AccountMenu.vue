<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

export interface AccountMenuAction {
  command: string;
  label: string;
  divided?: boolean;
}

const props = withDefaults(
  defineProps<{
    name: string;
    email: string;
    avatar: string;
    ariaLabel: string;
    triggerLabel: string;
    actions: AccountMenuAction[];
  }>(),
  {},
);

const emit = defineEmits<{
  select: [command: string];
}>();

const open = ref(false);
const root = ref<HTMLElement | null>(null);

function close(): void {
  open.value = false;
}

function toggle(): void {
  open.value = !open.value;
}

function choose(command: string): void {
  close();
  emit("select", command);
}

function onDocumentPointer(event: MouseEvent): void {
  if (!open.value) return;
  const target = event.target;
  if (target instanceof Node && root.value && !root.value.contains(target)) {
    close();
  }
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) close();
}

onMounted(() => {
  document.addEventListener("mousedown", onDocumentPointer);
  document.addEventListener("keydown", onDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener("mousedown", onDocumentPointer);
  document.removeEventListener("keydown", onDocumentKeydown);
});
</script>

<template>
  <div ref="root" class="account-menu">
    <button
      type="button"
      class="account-menu__trigger"
      :aria-label="props.ariaLabel"
      :title="`${props.name} · ${props.email}`"
      :aria-expanded="open"
      aria-haspopup="menu"
      data-test="sidebar-account-trigger"
      @click="toggle"
    >
      <span class="account-menu__avatar" aria-hidden="true">{{ props.avatar }}</span>
      <span class="account-menu__email">{{ props.email || props.name }}</span>
      <span class="account-menu__more" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <circle cx="3" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="13" cy="8" r="1.4" />
        </svg>
      </span>
    </button>
    <div
      v-if="open"
      class="account-menu__list"
      role="menu"
      :aria-label="props.triggerLabel"
      data-test="sidebar-account-menu"
    >
      <button
        v-for="action in props.actions"
        :key="action.command"
        type="button"
        role="menuitem"
        class="account-menu__item"
        :class="{ 'account-menu__item--divided': action.divided }"
        @click="choose(action.command)"
      >
        {{ action.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.account-menu {
  position: relative;
  width: 100%;
}

.account-menu__trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--motion);
}

.account-menu__trigger:hover {
  background: var(--surface-hover);
}

.account-menu__trigger:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.account-menu__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-full);
  background: var(--surface-raised);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
}

.account-menu__email {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-menu__more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  color: var(--text-muted);
  pointer-events: none;
}

.account-menu__list {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 70;
  display: grid;
  gap: 2px;
  padding: 4px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-popover);
}

.account-menu__item {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.account-menu__item:hover {
  background: var(--surface-hover);
}

.account-menu__item:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.account-menu__item--divided {
  margin-top: 4px;
  padding-top: 4px;
  min-height: 36px;
  border-top: 1px solid var(--line);
  border-radius: 0 0 var(--radius-sm) var(--radius-sm);
}
</style>
