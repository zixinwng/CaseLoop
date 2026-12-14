<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import DemoStatusChip from "./DemoStatusChip.vue";
import { COMMON_UI_COPY, DEMO_NOTICE_COPY } from "./copy";
import type { NavItem, NavSection } from "./types";

const props = withDefaults(
  defineProps<{
    navSections: NavSection[];
    activePath: string;
    isItemActive?: (item: NavItem) => boolean;
    demoMode?: boolean;
    demoTitle?: string;
    demoShortLabel?: string;
    demoBody?: string;
    demoExitLabel?: string;
    demoExitHref?: string;
    contentWidth?: "default" | "narrow" | "wide" | "full";
    menuAriaLabel?: string;
    closeMenuAriaLabel?: string;
    skipToContentLabel?: string;
    navAriaLabel?: string;
  }>(),
  {
    demoMode: false,
    demoTitle: DEMO_NOTICE_COPY.title,
    demoShortLabel: DEMO_NOTICE_COPY.shortLabel,
    demoBody: DEMO_NOTICE_COPY.body,
    demoExitLabel: DEMO_NOTICE_COPY.exitLabel,
    demoExitHref: "/",
    contentWidth: "default",
    menuAriaLabel: COMMON_UI_COPY.openMenu,
    closeMenuAriaLabel: COMMON_UI_COPY.closeMenu,
    skipToContentLabel: COMMON_UI_COPY.skipToContent,
    navAriaLabel: COMMON_UI_COPY.primaryNav,
  },
);

const emit = defineEmits<{
  navigate: [to: string];
  "demo-exit": [];
}>();

const drawerOpen = ref(false);

const mainInnerClass = computed(() => [
  "sl-main__inner",
  props.contentWidth !== "default" ? `sl-main__inner--${props.contentWidth}` : "",
]);

function checkActive(item: NavItem): boolean {
  if (props.isItemActive) {
    return props.isItemActive(item);
  }
  if (item.exact) {
    return props.activePath === item.to;
  }
  return (
    props.activePath === item.to ||
    props.activePath.startsWith(`${item.to}/`) ||
    props.activePath.startsWith(`${item.to}?`)
  );
}

function handleNavigate(to: string) {
  drawerOpen.value = false;
  emit("navigate", to);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && drawerOpen.value) {
    drawerOpen.value = false;
  }
}

watch(
  () => props.activePath,
  () => {
    drawerOpen.value = false;
  },
);

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div class="sl-shell">
    <a class="sl-skip-link" href="#sl-main-content">
      {{ props.skipToContentLabel }}
    </a>

    <header class="sl-header">
      <div class="sl-header__left">
        <button
          type="button"
          class="sl-menu-toggle"
          :aria-label="props.menuAriaLabel"
          :aria-expanded="drawerOpen"
          aria-controls="sl-nav-drawer"
          data-test="nav-drawer-toggle"
          @click="drawerOpen = true"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2.5 4.5H15.5M2.5 9H15.5M2.5 13.5H15.5"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <slot name="brand" />
      </div>

      <div v-if="$slots['header-center']" class="sl-header__center">
        <slot name="header-center" />
      </div>

      <div class="sl-header__right">
        <slot name="header-actions" />
        <DemoStatusChip
          v-if="props.demoMode"
          :title="props.demoTitle"
          :short-label="props.demoShortLabel"
          :body="props.demoBody"
          :exit-label="props.demoExitLabel"
          :exit-href="props.demoExitHref"
          @exit="emit('demo-exit')"
        />
        <slot name="header-user" />
      </div>
    </header>

    <div class="sl-body">
      <aside class="sl-aside" :aria-label="props.navAriaLabel">
        <nav class="sl-nav">
          <div
            v-for="section in props.navSections"
            :key="section.id"
            class="sl-nav__group"
          >
            <p class="sl-nav__heading">{{ section.label }}</p>
            <ul class="sl-nav__list">
              <li v-for="item in section.items" :key="item.id">
                <a
                  class="sl-nav__link"
                  :class="{ 'is-active': checkActive(item) }"
                  :href="item.to"
                  :aria-current="checkActive(item) ? 'page' : undefined"
                  @click.prevent="handleNavigate(item.to)"
                >
                  <span class="sl-nav__label">{{ item.label }}</span>
                  <span
                    v-if="item.badge !== undefined && item.badge !== null && item.badge !== 0"
                    class="sl-nav__badge"
                  >
                    {{ item.badge }}
                  </span>
                </a>
              </li>
            </ul>
          </div>
        </nav>

        <div v-if="$slots['sidebar-footer']" class="sl-aside__footer">
          <slot name="sidebar-footer" />
        </div>
      </aside>

      <main id="sl-main-content" class="sl-main">
        <div :class="mainInnerClass">
          <slot />
        </div>
      </main>
    </div>

    <div
      v-if="drawerOpen"
      id="sl-nav-drawer"
      class="sl-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="props.navAriaLabel"
      @click.self="drawerOpen = false"
    >
      <div class="sl-drawer">
        <div class="sl-drawer__header">
          <slot name="brand" />
          <button
            type="button"
            class="sl-drawer__close"
            :aria-label="props.closeMenuAriaLabel"
            @click="drawerOpen = false"
          >
            ✕
          </button>
        </div>

        <div class="sl-drawer__body">
          <nav class="sl-nav" :aria-label="props.navAriaLabel">
            <div
              v-for="section in props.navSections"
              :key="section.id"
              class="sl-nav__group"
            >
              <p class="sl-nav__heading">{{ section.label }}</p>
              <ul class="sl-nav__list">
                <li v-for="item in section.items" :key="item.id">
                  <a
                    class="sl-nav__link"
                    :class="{ 'is-active': checkActive(item) }"
                    :href="item.to"
                    :aria-current="checkActive(item) ? 'page' : undefined"
                    @click.prevent="handleNavigate(item.to)"
                  >
                    <span class="sl-nav__label">{{ item.label }}</span>
                    <span
                      v-if="item.badge !== undefined && item.badge !== null && item.badge !== 0"
                      class="sl-nav__badge"
                    >
                      {{ item.badge }}
                    </span>
                  </a>
                </li>
              </ul>
            </div>
          </nav>
        </div>

        <div v-if="$slots['drawer-footer'] || $slots['sidebar-footer']" class="sl-drawer__footer">
          <slot name="drawer-footer">
            <slot name="sidebar-footer" />
          </slot>
        </div>
      </div>
    </div>
  </div>
</template>
