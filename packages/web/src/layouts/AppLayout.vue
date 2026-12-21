<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useTheme } from "../ui/theme/vue";
import ThemeToggle from "../ui/theme/ThemeToggle.vue";
import { useAuthStore, type Role } from "../stores/auth";
import { useDemoStore } from "../stores/demo";
import { getDashboardSummary } from "../api/governance";
import { GITHUB_URL } from "../demo";
import AccountMenu, {
  type AccountMenuAction,
} from "../ui/AccountMenu.vue";
import AppButton from "../ui/AppButton.vue";
import BrandLockup from "../ui/BrandLockup.vue";
import CommandPalette, {
  type CommandItem,
} from "../ui/CommandPalette.vue";
import UiBadge from "../ui/UiBadge.vue";
import UiCard from "../ui/UiCard.vue";
import { AppShell } from "../ui-kit";
import type { NavSection } from "../ui-kit";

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
const { isDark, toggleTheme } = useTheme();
const themeLabel = computed(() =>
  isDark.value ? t("theme.toLight") : t("theme.toDark"),
);

const pendingAttribution = ref(0);
const paletteOpen = ref(false);

onMounted(() => {
  void demoStore.load();
  void loadPending();
  document.addEventListener("keydown", onDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onDocumentKeydown);
});

function onDocumentKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    paletteOpen.value = !paletteOpen.value;
  }
}

async function loadPending() {
  try {
    const summary = await getDashboardSummary();
    pendingAttribution.value = summary.pending_attribution_clusters ?? 0;
  } catch {
    // Navigation must not be blocked by a failed badge request.
    pendingAttribution.value = 0;
  }
}

const navSections = computed<NavSection[]>(() => {
  const role = auth.role;
  if (role === null) return [];
  return NAV_GROUPS.map((group) => ({
    id: group.key,
    label: t(group.labelKey),
    items: group.items
      .filter(
        (item) =>
          item.roles.includes(role) && router.resolve(item.to).matched.length > 0,
      )
      .map((item) => ({
        id: item.to,
        label: t(item.labelKey),
        to: item.to,
        badge: item.to === "/clusters" ? pendingAttribution.value : undefined,
      })),
  })).filter((group) => group.items.length > 0);
});

const canWrite = computed(
  () => auth.role === "tenant_admin" || auth.role === "member",
);

const canTokens = computed(
  () => auth.role === "tenant_admin" || auth.role === "member",
);

const userInitial = computed(
  () => auth.user?.name?.trim().charAt(0).toUpperCase() ?? "",
);

const commands = computed<CommandItem[]>(() => {
  const items: CommandItem[] = [];
  for (const section of navSections.value) {
    for (const item of section.items) {
      items.push({
        id: `nav-${item.id}`,
        group: t("layout.commandNav"),
        label: item.label,
        hint: section.label,
        run: () => void router.push(item.to),
      });
    }
  }
  if (canWrite.value) {
    items.push({
      id: "action-report",
      group: t("layout.commandActions"),
      label: t("layout.actions.report"),
      hint: "R",
      run: () => void router.push("/report"),
    });
  }
  items.push({
    id: "action-theme",
    group: t("layout.commandActions"),
    label: isDark.value ? t("theme.toLight") : t("theme.toDark"),
    run: toggleTheme,
  });
  if (canTokens.value) {
    items.push({
      id: "action-tokens",
      group: t("layout.commandActions"),
      label: t("layout.nav.tokens"),
      run: () => void router.push("/admin/tokens"),
    });
  }
  items.push({
    id: "action-help",
    group: t("layout.commandActions"),
    label: t("layout.helpFeedback"),
    run: () => window.open(GITHUB_URL, "_blank", "noopener,noreferrer"),
  });
  return items;
});

const accountActions = computed<AccountMenuAction[]>(() => {
  const items: AccountMenuAction[] = [];
  if (canTokens.value) {
    items.push({ command: "tokens", label: t("layout.nav.tokens") });
  }
  items.push({ command: "help", label: t("layout.helpFeedback") });
  items.push({
    command: "logout",
    label: t("layout.logout"),
    divided: true,
  });
  return items;
});

async function logout() {
  await auth.logout();
  await router.push("/login");
}

function onUserCommand(command: string) {
  if (command === "tokens") {
    void router.push("/admin/tokens");
    return;
  }
  if (command === "help") {
    window.open(GITHUB_URL, "_blank", "noopener,noreferrer");
    return;
  }
  if (command === "logout") {
    void logout();
  }
}
</script>

<template>
  <AppShell
    :nav-sections="navSections"
    :active-path="route.path"
    :demo-mode="demoStore.demo"
    :demo-title="t('demo.bannerTitle')"
    :demo-body="t('demo.bannerBody')"
    :demo-exit-label="t('demo.bannerAction')"
    @navigate="(to) => router.push(to)"
    @demo-exit="router.push('/')"
  >
    <template #brand>
      <RouterLink class="app-header__brand" to="/dashboard">
        <BrandLockup />
      </RouterLink>
    </template>

    <template #header-actions>
      <button
        type="button"
        class="command-trigger"
        :aria-label="t('layout.commandTriggerLabel')"
        data-test="command-palette-trigger"
        @click="paletteOpen = true"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.4" />
          <path d="m10.6 10.6 3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
        </svg>
        <span class="command-trigger__label">{{ t("layout.commandTrigger") }}</span>
        <kbd class="command-trigger__key">⌘K</kbd>
      </button>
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
        v-if="canTokens"
        class="app-header__token"
        to="/admin/tokens"
      >
        {{ t("layout.tokens") }}
      </RouterLink>
    </template>

    <template #sidebar-footer>
      <AccountMenu
        :name="auth.user?.name ?? ''"
        :email="auth.user?.email ?? ''"
        :avatar="userInitial || 'C'"
        :aria-label="`${t('layout.accountMenu')}: ${auth.user?.name ?? ''}`"
        :trigger-label="t('layout.accountMenu')"
        :actions="accountActions"
        @select="onUserCommand"
      />
    </template>

    <template #drawer-footer>
      <div class="nav-drawer-foot">
        <div class="nav-drawer-user">
          <span class="nav-drawer-user__name">{{ auth.user?.name }}</span>
          <span class="nav-drawer-user__email">{{ auth.user?.email }}</span>
          <UiBadge v-if="auth.role" tone="accent">
            {{ t(`layout.roles.${auth.role}`) }}
          </UiBadge>
        </div>
        <AppButton variant="secondary" size="sm" @click="logout">
          {{ t("layout.logout") }}
        </AppButton>
      </div>
    </template>

    <router-view v-slot="{ Component }">
      <component :is="Component" v-if="Component" />
      <UiCard v-else :title="t('page.home.title')">
        <p class="home-welcome">
          {{ t("page.home.welcome", { name: auth.user?.name ?? "" }) }}
        </p>
        <p class="home-description">{{ t("page.home.description") }}</p>
      </UiCard>
    </router-view>
  </AppShell>

  <CommandPalette
    :open="paletteOpen"
    :items="commands"
    :title="t('layout.commandPaletteTitle')"
    :search-placeholder="t('layout.commandSearchPlaceholder')"
    :empty-text="t('layout.commandEmpty')"
    :hint-navigate="t('layout.commandHintNavigate')"
    :hint-close="t('layout.commandHintClose')"
    @close="paletteOpen = false"
  />
</template>

<style scoped>
.app-header__brand {
  color: inherit;
  text-decoration: none;
}

.app-header__token {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.app-header__token:hover {
  color: var(--accent);
}

.command-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  width: 216px;
  height: 34px;
  padding: 0 8px 0 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  color: var(--text-faint);
  font-family: var(--font-sans);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--motion),
    background var(--motion),
    color var(--motion);
}

.command-trigger:hover {
  border-color: var(--line-strong);
  background: var(--surface-hover);
  color: var(--text);
}

.command-trigger:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.command-trigger__label {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.command-trigger__key {
  flex: 0 0 auto;
  padding: 1px 5px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-xs);
  background: var(--surface);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.4;
}

.sl-shell :deep(.sl-aside__footer) {
  position: sticky;
  bottom: 0;
  z-index: 2;
  margin-top: var(--space-4);
  padding: var(--space-3) 2px 2px;
  background: var(--surface);
}

.nav-drawer-foot {
  display: grid;
  gap: var(--space-3);
}

.nav-drawer-user {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.nav-drawer-user__name {
  font-size: 13px;
  font-weight: 600;
}

.nav-drawer-user__email {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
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

@media (max-width: 959px) {
  .app-header__token {
    display: none;
  }

  .command-trigger {
    width: 34px;
    padding: 0;
    justify-content: center;
  }

  .command-trigger__label,
  .command-trigger__key {
    display: none;
  }
}

@media (max-width: 639px) {
  .command-trigger {
    display: none;
  }
}
</style>
