<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  run: () => void;
}

const props = withDefaults(
  defineProps<{
    open: boolean;
    items: CommandItem[];
    title: string;
    searchPlaceholder: string;
    emptyText: string;
    hintNavigate: string;
    hintClose: string;
  }>(),
  {},
);

const emit = defineEmits<{
  close: [];
}>();

const query = ref("");
const selectedIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);
let previousFocus: HTMLElement | null = null;

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

const filtered = computed(() => {
  const q = normalize(query.value);
  if (!q) return props.items;
  return props.items.filter((item) =>
    [item.label, item.group, item.hint, item.keywords]
      .filter(Boolean)
      .some((field) => normalize(field ?? "").includes(q)),
  );
});

const groups = computed(() => {
  const result: Array<{
    name: string;
    items: Array<{ item: CommandItem; index: number }>;
  }> = [];
  filtered.value.forEach((item, index) => {
    const existing = result.find((group) => group.name === item.group);
    if (existing) existing.items.push({ item, index });
    else result.push({ name: item.group, items: [{ item, index }] });
  });
  return result;
});

watch(
  () => props.open,
  async (open) => {
    if (open) {
      previousFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      query.value = "";
      selectedIndex.value = 0;
      await nextTick();
      inputRef.value?.focus();
    } else {
      previousFocus?.focus?.();
      previousFocus = null;
    }
  },
);

watch(filtered, () => {
  if (selectedIndex.value >= filtered.value.length) {
    selectedIndex.value = Math.max(0, filtered.value.length - 1);
  }
});

function close(): void {
  emit("close");
}

function execute(item: CommandItem | undefined): void {
  if (!item) return;
  close();
  item.run();
}

function move(delta: number): void {
  const total = filtered.value.length;
  if (total === 0) return;
  selectedIndex.value = (selectedIndex.value + delta + total) % total;
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    close();
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    move(1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    move(-1);
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    execute(filtered.value[selectedIndex.value]);
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  onKeydown(event);
}

watch(
  () => props.open,
  (open) => {
    if (typeof window === "undefined") return;
    if (open) window.addEventListener("keydown", onWindowKeydown);
    else window.removeEventListener("keydown", onWindowKeydown);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("keydown", onWindowKeydown);
  }
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="cmdk-backdrop"
      role="presentation"
      @mousedown.self="close"
    >
      <section
        class="cmdk"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        data-test="command-palette"
      >
        <header class="cmdk__head">
          <svg
            class="cmdk__search-icon"
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.4" />
            <path d="m10.6 10.6 3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
          <input
            ref="inputRef"
            v-model="query"
            class="cmdk__input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-listbox"
            :aria-activedescendant="filtered.length > 0 ? `cmdk-item-${selectedIndex}` : undefined"
            :placeholder="searchPlaceholder"
            autocomplete="off"
            spellcheck="false"
            @keydown="onKeydown"
          />
          <kbd class="cmdk__esc">Esc</kbd>
        </header>

        <div id="cmdk-listbox" class="cmdk__list" role="listbox" :aria-label="title">
          <p v-if="filtered.length === 0" class="cmdk__empty">{{ emptyText }}</p>
          <template v-for="group in groups" :key="group.name">
            <p class="cmdk__group">{{ group.name }}</p>
            <button
              v-for="{ item, index } in group.items"
              :id="`cmdk-item-${index}`"
              :key="item.id"
              type="button"
              class="cmdk__item"
              :class="{ 'is-selected': index === selectedIndex }"
              role="option"
              :aria-selected="index === selectedIndex"
              data-test="command-item"
              @mouseenter="selectedIndex = index"
              @click="execute(item)"
            >
              <span class="cmdk__item-label">{{ item.label }}</span>
              <span v-if="item.hint" class="cmdk__item-hint">{{ item.hint }}</span>
              <span class="cmdk__enter" aria-hidden="true">↵</span>
            </button>
          </template>
        </div>

        <footer class="cmdk__foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> {{ hintNavigate }}</span>
          <span><kbd>↵</kbd> {{ hintNavigate }}</span>
          <span><kbd>Esc</kbd> {{ hintClose }}</span>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.cmdk-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: min(18vh, 150px) 16px 24px;
  background: var(--overlay);
}

.cmdk {
  width: min(620px, 100%);
  overflow: hidden;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-popover);
}

.cmdk__head {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 46px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
}

.cmdk__search-icon {
  flex: 0 0 auto;
  color: var(--text-faint);
}

.cmdk__input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 14px;
}

.cmdk__input:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
  border-radius: var(--radius-xs);
}

.cmdk__input::placeholder {
  color: var(--text-faint);
}

.cmdk__esc,
.cmdk__foot kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid var(--line);
  border-radius: var(--radius-xs);
  background: var(--surface-raised);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1;
}

.cmdk__list {
  max-height: min(52vh, 420px);
  overflow-y: auto;
  padding: 6px;
}

.cmdk__group {
  margin: 8px 8px 4px;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.cmdk__group:first-child {
  margin-top: 2px;
}

.cmdk__item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 36px;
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

.cmdk__item.is-selected {
  background: var(--accent-soft);
  color: var(--text);
}

.cmdk__item.is-selected .cmdk__enter {
  color: var(--accent);
}

.cmdk__item:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.cmdk__item-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cmdk__item-hint {
  flex: 0 0 auto;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
}

.cmdk__enter {
  flex: 0 0 auto;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.cmdk__empty {
  margin: 0;
  padding: 28px 12px;
  color: var(--text-muted);
  font-size: 13px;
  text-align: center;
}

.cmdk__foot {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 14px;
  border-top: 1px solid var(--line);
  background: var(--surface-raised);
  color: var(--text-faint);
  font-size: 11px;
}

.cmdk__foot span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
</style>
