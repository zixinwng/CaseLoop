<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useTheme } from "../ui/theme/vue";
import ThemeToggle from "../ui/theme/ThemeToggle.vue";
import { useAuthStore, type Role } from "../stores/auth";
import { useDemoStore } from "../stores/demo";
import { getDashboardSummary } from "../api/governance";
import AppButton from "../ui/AppButton.vue";
import BrandLockup from "../ui/BrandLockup.vue";
import UiBadge from "../ui/UiBadge.vue";
import UiCard from "../ui/UiCard.vue";

interface NavItem {
  to: string;
  labelKey: string;
  roles: Role[];
}

interface NavGroup {
  key: string;
  labelKey: string;
  items: NavItem[];
}

// UX-only filtering: the worker still enforces every permission.
const NAV_GROUPS: NavGroup[] = [
  {
    key: "run",
    labelKey: "layout.groups.run",
    items: [
      {
        to: "/dashboard",
        labelKey: "layout.nav.home",
        roles: ["tenant_admin", "member", "viewer"],
      },
      {
        to: "/clusters",
        labelKey: "layout.nav.clusters",
        roles: ["tenant_admin", "member", "viewer"],
      },
      {
        to: "/cases",
        labelKey: "layout.nav.cases",
        roles: ["tenant_admin", "member", "viewer"],
      },
    ],
  },
  {
    key: "assets",
    labelKey: "layout.groups.assets",
    items: [
      {
        to: "/report",
        labelKey: "layout.nav.report",
        roles: ["tenant_admin", "member"],
      },
      {
        to: "/admin/connectors",
        labelKey: "layout.nav.connectors",
        roles: ["tenant_admin"],
      },
    ],
  },
  {
    key: "ai",
    labelKey: "layout.groups.ai",
    items: [
      {
        to: "/admin/llm-providers",
        labelKey: "layout.nav.llmProviders",
        roles: ["tenant_admin"],
      },
    ],
  },
  {
    key: "settings",
    labelKey: "layout.groups.settings",
    items: [
      {
        to: "/admin/integrations",
        labelKey: "layout.nav.integrations",
        roles: ["tenant_admin"],
      },
      {
        to: "/admin/members",
        labelKey: "layout.nav.members",
        roles: ["tenant_admin"],
      },
      {
        to: "/admin/tokens",
        labelKey: "layout.nav.tokens",
        roles: ["tenant_admin", "member"],
      },
      {
        to: "/admin/trust",
        labelKey: "layout.nav.trust",
        roles: ["tenant_admin"],
      },
      {
        to: "/admin/audit",
        labelKey: "layout.nav.audit",
        roles: ["tenant_admin"],
      },
    ],
  },
];

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const demoStore = useDemoStore();
const { isDark } = useTheme();
const themeLabel = computed(() =>
  isDark.value ? t("theme.toLight") : t("theme.toDark"),
);

const drawerOpen = ref(false);
const drawer = ref<HTMLElement | null>(null);
const menuButton = ref<HTMLElement | null>(null);
const pendingAttribution = ref(0);

onMounted(() => {
  void demoStore.load();
  void loadPending();
  window.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  document.body.style.overflow = "";
});

watch(
  () => route.fullPath,
  () => closeDrawer(),
);

async function loadPending() {
  try {
    const summary = await getDashboardSummary();
    pendingAttribution.value = summary.pending_attribution_clusters ?? 0;
  } catch {
    // Navigation must not be blocked by a failed badge request.
    pendingAttribution.value = 0;
  }
}

function closeDrawer() {
  drawerOpen.value = false;
  document.body.style.overflow = "";
}

function onKeydown(event: KeyboardEvent) {
  if (!drawerOpen.value) return;
  if (event.key === "Escape") {
    closeDrawer();
    menuButton.value?.focus();
    return;
  }
  if (event.key !== "Tab" || drawer.value === null) return;
  const focusable = drawer.value.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
  );
  if (focusable.length === 0) return;
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function toggleDrawer() {
  drawerOpen.value = !drawerOpen.value;
  document.body.style.overflow = drawerOpen.value ? "hidden" : "";
  if (drawerOpen.value) {
    await nextTick();
    drawer.value
      ?.querySelector<HTMLElement>("a[href], button:not([disabled])")
      ?.focus();
  }
}

const navGroups = computed(() => {
  const role = auth.role;
  if (role === null) return [];
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        item.roles.includes(role) && router.resolve(item.to).matched.length > 0,
    ),
  })).filter((group) => group.items.length > 0);
});

const canWrite = computed(
  () => auth.role === "tenant_admin" || auth.role === "member",
);

async function logout() {
  await auth.logout();
  await router.push("/login");
}
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <button
        ref="menuButton"
        type="button"
        class="app-header__menu"
        :aria-expanded="drawerOpen"
        aria-controls="app-sidebar"
        @click="toggleDrawer"
      >
        <span class="app-header__menu-bar" aria-hidden="true" />
        <span class="app-header__menu-bar" aria-hidden="true" />
        <span class="app-header__menu-bar" aria-hidden="true" />
        <span class="sr-only">{{ t("layout.menu") }}</span>
      </button>

      <RouterLink class="app-header__brand" to="/dashboard">
        <BrandLockup />
      </RouterLink>

      <div class="app-header__actions">
        <AppButton
          v-if="canWrite"
          variant="primary"
          size="sm"
          @click="router.push('/report')"
        >
          {{ t("layout.actions.report") }}
        </AppButton>
        <ThemeToggle :label="themeLabel" />
        <RouterLink
          v-if="auth.role === 'tenant_admin' || auth.role === 'member'"
          class="app-header__token"
          to="/admin/tokens"
        >
          {{ t("layout.tokens") }}
        </RouterLink>
        <div class="user-menu" role="group" :aria-label="t('layout.userMenu')">
          <div class="user-menu__identity">
            <span class="user-menu__name">{{ auth.user?.name }}</span>
            <span class="user-menu__tenant">{{ auth.tenant?.name }}</span>
          </div>
          <UiBadge v-if="auth.role" tone="accent">
            {{ t(`layout.roles.${auth.role}`) }}
          </UiBadge>
          <AppButton variant="ghost" size="sm" @click="logout">
            {{ t("layout.logout") }}
          </AppButton>
        </div>
      </div>
    </header>

    <div v-if="demoStore.demo" class="demo-banner" role="status">
      <span class="demo-banner__title">{{ t("layout.demo.title") }}</span>
      <span>{{ t("layout.demo.banner") }}</span>
      <RouterLink class="demo-banner__action" to="/">
        {{ t("layout.demo.back") }}
      </RouterLink>
    </div>

    <div class="app-body">
      <div
        v-if="drawerOpen"
        class="app-drawer-overlay"
        aria-hidden="true"
        @click="closeDrawer"
      />
      <aside
        id="app-sidebar"
        ref="drawer"
        class="app-sidebar"
        :class="{ 'app-sidebar--open': drawerOpen }"
        :aria-hidden="drawerOpen ? undefined : 'false'"
      >
        <nav class="app-nav" :aria-label="t('layout.nav.title')">
          <section
            v-for="group in navGroups"
            :key="group.key"
            class="app-nav__group"
          >
            <p class="app-nav__title">{{ t(group.labelKey) }}</p>
            <RouterLink
              v-for="item in group.items"
              :key="item.to"
              :to="item.to"
              class="app-nav__link"
            >
              <span class="app-nav__label">{{ t(item.labelKey) }}</span>
              <span
                v-if="item.to === '/clusters' && pendingAttribution > 0"
                class="app-nav__badge"
                :aria-label="t('layout.pendingBadge', { count: pendingAttribution })"
              >
                {{ pendingAttribution }}
              </span>
            </RouterLink>
          </section>
        </nav>
      </aside>

      <main class="app-main">
        <router-view v-slot="{ Component }">
          <component :is="Component" v-if="Component" />
          <UiCard v-else :title="t('page.home.title')">
            <p class="home-welcome">
              {{ t("page.home.welcome", { name: auth.user?.name ?? "" }) }}
            </p>
            <p class="home-description">{{ t("page.home.description") }}</p>
          </UiCard>
        </router-view>
      </main>
    </div>
  </div>
</template>

<style scoped>
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.app-shell {
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.app-header {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  height: var(--shell-header);
  padding: 0 var(--page-pad);
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}

.app-header__brand {
  color: inherit;
  text-decoration: none;
}

.app-header__actions {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-left: auto;
}

.app-header__token {
  color: var(--text-muted);
  font-size: 0.82rem;
  font-weight: 600;
}

.app-header__token:hover {
  color: var(--accent);
}

.app-header__menu {
  display: none;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  width: 34px;
  height: 34px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: transparent;
  cursor: pointer;
}

.app-header__menu-bar {
  display: block;
  height: 1.5px;
  background: var(--text);
}

.user-menu {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.user-menu__identity {
  display: grid;
  line-height: 1.2;
  text-align: right;
}

.user-menu__name {
  font-size: 0.84rem;
  font-weight: 600;
}

.user-menu__tenant {
  color: var(--text-muted);
  font-size: 0.72rem;
}

.demo-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin: var(--space-4) var(--page-pad) 0;
  padding: 10px 16px;
  border: 1px solid var(--accent);
  border-radius: var(--radius-md);
  background: var(--accent-soft);
  color: var(--text);
  font-size: 13px;
}

.demo-banner__title {
  font-weight: 700;
}

.demo-banner__action {
  margin-left: auto;
  padding: 4px 12px;
  border: 1px solid var(--accent);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--accent-on-tint);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}

.demo-banner__action:hover {
  background: var(--surface);
}

.app-body {
  flex: 1;
  display: grid;
  grid-template-columns: var(--shell-aside) minmax(0, 1fr);
}

.app-sidebar {
  border-right: 1px solid var(--line);
  background: var(--surface);
  padding: 0.9rem 0.7rem;
}

.app-nav {
  display: grid;
  gap: 1rem;
}

.app-nav__group {
  display: grid;
  gap: 0.15rem;
}

.app-nav__title {
  margin: 0 0.55rem 0.35rem;
  color: var(--text-faint);
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.app-nav__link {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: var(--nav-item-height);
  padding: 0 0.55rem;
  border-radius: var(--radius-md);
  color: var(--text-muted);
  font-size: 0.86rem;
  text-decoration: none;
  transition:
    background var(--motion),
    color var(--motion);
}

.app-nav__link:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.app-nav__link.router-link-exact-active {
  background: var(--accent-soft);
  box-shadow: inset 2px 0 0 var(--accent);
  color: var(--accent-on-tint);
  font-weight: 600;
}

.app-nav__label {
  min-width: 0;
}

.app-nav__badge {
  margin-left: auto;
  min-width: 1.25rem;
  padding: 0 0.3rem;
  border-radius: var(--radius-full);
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: 0.68rem;
  font-weight: 700;
  text-align: center;
  line-height: 1.35rem;
}

.app-main {
  min-width: 0;
  padding: var(--page-pad);
}

.home-welcome {
  margin: 0 0 0.5rem;
  font-weight: 600;
}

.home-description {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.88rem;
  line-height: 1.55;
}

.app-drawer-overlay {
  display: none;
}

@media (max-width: 959px) {
  .app-header {
    height: var(--shell-header-phone);
  }

  .app-header__menu {
    display: inline-flex;
  }

  .app-header__token,
  .user-menu__identity {
    display: none;
  }

  .app-body {
    grid-template-columns: 1fr;
  }

  .app-drawer-overlay {
    display: block;
    position: fixed;
    inset: var(--shell-header-phone) 0 0;
    z-index: 24;
    background: var(--overlay);
  }

  .app-sidebar {
    position: fixed;
    top: var(--shell-header-phone);
    bottom: 0;
    left: 0;
    z-index: 25;
    width: min(280px, 84vw);
    transform: translateX(-100%);
    transition: transform var(--motion);
    overflow-y: auto;
  }

  .app-sidebar--open {
    transform: translateX(0);
  }

  .app-main {
    padding: var(--page-pad);
  }
}

@media (max-width: 639px) {
  .app-header__actions {
    gap: 0.4rem;
  }
}
</style>
