<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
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
const { isDark } = useTheme();
const themeLabel = computed(() =>
  isDark.value ? t("theme.toLight") : t("theme.toDark"),
);

const pendingAttribution = ref(0);

onMounted(() => {
  void demoStore.load();
  void loadPending();
});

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

async function logout() {
  await auth.logout();
  await router.push("/login");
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
    </template>

    <template #header-user>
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
</template>

<style scoped>
.app-header__brand {
  color: inherit;
  text-decoration: none;
}

.app-header__token {
  color: var(--text-muted);
  font-size: 0.82rem;
  font-weight: 600;
}

.app-header__token:hover {
  color: var(--accent);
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
  .app-header__token,
  .user-menu__identity {
    display: none;
  }
}

@media (max-width: 639px) {
  .user-menu {
    gap: 0.4rem;
  }
}
</style>
