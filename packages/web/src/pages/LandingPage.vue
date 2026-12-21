<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";

import AttributionResult from "../components/landing/AttributionResult.vue";
import GovernanceFlow from "../components/landing/GovernanceFlow.vue";
import HeroClusterProof from "../components/landing/HeroClusterProof.vue";
import ResponsibilityCards from "../components/landing/ResponsibilityCards.vue";
import { GITHUB_URL, demoCredentials, type DemoRole } from "../demo";
import { resolveLandingCta } from "../landing-cta";
import { useAuthStore } from "../stores/auth";
import { useDemoStore } from "../stores/demo";
import AppButton from "../ui/AppButton.vue";
import BrandLockup from "../ui/BrandLockup.vue";
import ThemeToggle from "../ui/theme/ThemeToggle.vue";
import { useTheme } from "../ui/theme/vue";

type NavLink = { href: string; label: string };
type Fact = { value: string; label: string; note: string };
type ProblemRow = { pain: string; painDesc: string; fix: string; fixDesc: string };
type TrustGate = { name: string; plain: string; desc: string; icon: string };
type DevPoint = string;
type DevChainItem = { label: string; value: string };
type FaqItem = { q: string; a: string };

const { t, tm } = useI18n();
const router = useRouter();
const auth = useAuthStore();
const demoStore = useDemoStore();
const { isDark } = useTheme();

const entering = ref(false);
const enterError = ref(false);
const needsSetup = ref(false);
const scrolled = ref(false);
const copyState = ref<"idle" | "copied" | "error">("idle");

const navLinks = tm("page.landing.nav.links") as NavLink[];
const facts = tm("page.landing.facts.items") as Fact[];
const problemRows = tm("page.landing.problem.rows") as ProblemRow[];
const trustGates = tm("page.landing.trust.gates") as TrustGate[];
const devPoints = tm("page.landing.dev.points") as DevPoint[];
const devChain = tm("page.landing.dev.chain") as DevChainItem[];
const faqItems = tm("page.landing.faq.items") as FaqItem[];
const heroTitleLines = tm("page.landing.hero.titleLines") as string[];
const problemTitleLines = tm("page.landing.problem.titleLines") as string[];
const resultTitleLines = tm("page.landing.results.titleLines") as string[];
const trustTitleLines = tm("page.landing.trust.titleLines") as string[];
const responsibilityTitleLines = tm("page.landing.responsibilities.titleLines") as string[];
const devTitleLines = tm("page.landing.dev.titleLines") as string[];
const finalTitleLines = tm("page.landing.finalCta.titleLines") as string[];
const compareColumns = tm("page.landing.compare.cols") as string[];
const compareRows = tm("page.landing.compare.rows") as Array<{ k: string; v: string[] }>;

const themeLabel = computed(() =>
  isDark.value ? t("theme.toLight") : t("theme.toDark"),
);
const cta = computed(() =>
  resolveLandingCta({
    loggedIn: auth.user !== null,
    demo: demoStore.demo,
    needsSetup: needsSetup.value,
  }),
);
const isDemo = computed(() => cta.value.kind === "demo");
const primaryLabel = computed(() => {
  switch (cta.value.kind) {
    case "console":
      return t("page.landing.hero.consoleCta");
    case "setup":
      return t("page.landing.hero.setupCta");
    case "login":
      return t("page.landing.hero.loginCta");
    default:
      return t("page.landing.hero.ctaAdmin");
  }
});

function onScroll(): void {
  scrolled.value = window.scrollY > 8;
}

onMounted(async () => {
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  await demoStore.load();
  try {
    await auth.fetchMe();
  } catch {
    // Public page: a failed /me must not block the landing.
  }
  try {
    needsSetup.value = await auth.needsSetup();
  } catch {
    needsSetup.value = false;
  }
});

onBeforeUnmount(() => window.removeEventListener("scroll", onScroll));

async function enterAs(role: DemoRole): Promise<void> {
  if (entering.value) return;
  entering.value = true;
  enterError.value = false;
  try {
    const { email, password } = demoCredentials(role);
    await auth.login({ email, password });
    await router.push("/dashboard");
  } catch {
    enterError.value = true;
  } finally {
    entering.value = false;
  }
}

async function onPrimary(): Promise<void> {
  switch (cta.value.kind) {
    case "demo":
      await enterAs("admin");
      return;
    case "console":
      await router.push("/dashboard");
      return;
    case "setup":
      await router.push("/setup");
      return;
    default:
      await router.push("/login");
  }
}

async function copyCode(): Promise<void> {
  try {
    if (!navigator.clipboard) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(t("page.landing.dev.code"));
    copyState.value = "copied";
  } catch {
    copyState.value = "error";
  }
  window.setTimeout(() => {
    copyState.value = "idle";
  }, 1800);
}
</script>

<template>
  <div id="top" class="cl-landing">
    <header class="cl-nav" :class="{ 'is-scrolled': scrolled }">
      <div class="cl-nav-inner">
        <a class="cl-brand" href="#top" :aria-label="t('page.landing.nav.home')">
          <BrandLockup />
        </a>
        <nav class="cl-links" :aria-label="t('page.landing.nav.aria')">
          <a v-for="link in navLinks" :key="link.href" :href="link.href">{{ link.label }}</a>
        </nav>
        <div class="cl-nav-actions">
          <a class="cl-gh" :href="GITHUB_URL" target="_blank" rel="noopener">
            {{ t("page.landing.nav.github") }}
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
              <path d="M3 9 9 3M4 3h5v5" fill="none" stroke="currentColor" stroke-width="1.2" />
            </svg>
          </a>
          <ThemeToggle :label="themeLabel" />
          <AppButton variant="primary" size="sm" :loading="entering" @click="onPrimary">
            {{ primaryLabel }}
          </AppButton>
        </div>
      </div>
    </header>

    <main>
      <section class="cl-hero">
        <div class="cl-hero-grid">
          <div class="cl-hero-copy">
            <p class="cl-eyebrow">
              <span class="cl-eyebrow-rule" aria-hidden="true" />
              {{ t("page.landing.hero.eyebrow") }}
            </p>
            <h1 class="cl-h1">
              <span
                v-for="(line, index) in heroTitleLines"
                :key="line"
                class="cl-h1-line"
                :class="{ 'cl-h1-line--lead': index === 0 }"
              >{{ line }}</span>
            </h1>
            <p class="cl-lead">{{ t("page.landing.hero.subtitle") }}</p>
            <div class="cl-actions">
              <button class="cl-btn cl-btn--primary" type="button" :disabled="entering" @click="onPrimary">
                {{ entering ? t("page.landing.hero.entering") : primaryLabel }}
              </button>
              <button
                v-if="isDemo"
                class="cl-link"
                type="button"
                :disabled="entering"
                @click="enterAs('member')"
              >
                {{ t("page.landing.hero.ctaMember") }}
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
                </svg>
              </button>
              <a v-else class="cl-link" href="#how">
                {{ t("page.landing.hero.secondary") }}
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
                </svg>
              </a>
            </div>
            <p v-if="isDemo" class="cl-hint">{{ t("page.landing.hero.hint") }}</p>
            <p v-if="enterError" class="cl-error" role="alert">{{ t("page.landing.hero.enterError") }}</p>
          </div>
          <HeroClusterProof class="cl-proof" />
        </div>
      </section>

      <section class="cl-facts" :aria-label="t('page.landing.facts.aria')">
        <dl class="cl-facts-grid">
          <div v-for="fact in facts" :key="fact.label" class="cl-fact">
            <dt class="cl-fact-value">{{ fact.value }}</dt>
            <dd class="cl-fact-label">{{ fact.label }}</dd>
            <dd class="cl-fact-note">{{ fact.note }}</dd>
          </div>
        </dl>
        <p class="cl-facts-note">{{ t("page.landing.facts.note") }}</p>
      </section>

      <section class="cl-section cl-problem">
        <span id="problem" class="cl-anchor" aria-hidden="true" />
        <header class="cl-head cl-head--sticky">
          <span class="cl-index">{{ t("page.landing.problem.index") }}</span>
          <h2 class="cl-h2"><span v-for="line in problemTitleLines" :key="line">{{ line }}</span></h2>
          <p class="cl-note">{{ t("page.landing.problem.note") }}</p>
        </header>
        <div class="cl-problem-list">
          <article v-for="(row, index) in problemRows" :key="row.pain" class="cl-problem-row">
            <span class="cl-row-index" aria-hidden="true">0{{ index + 1 }}</span>
            <div class="cl-pain">
              <span class="cl-kicker cl-kicker--danger">{{ t("page.landing.problem.current") }}</span>
              <h3>{{ row.pain }}</h3>
              <p>{{ row.painDesc }}</p>
            </div>
            <div class="cl-fix">
              <span class="cl-kicker">{{ t("page.landing.problem.solution") }}</span>
              <h3>{{ row.fix }}</h3>
              <p>{{ row.fixDesc }}</p>
            </div>
          </article>
        </div>
      </section>

      <section class="cl-section cl-section--band">
        <header id="how" class="cl-head">
          <span class="cl-index">{{ t("page.landing.how.index") }}</span>
          <h2 class="cl-h2">{{ t("page.landing.how.title") }}</h2>
          <p class="cl-note">{{ t("page.landing.how.note") }}</p>
        </header>
        <GovernanceFlow />
      </section>

      <section class="cl-section">
        <header id="results" class="cl-head cl-head--left">
          <span class="cl-index">{{ t("page.landing.results.index") }}</span>
          <h2 class="cl-h2"><span v-for="line in resultTitleLines" :key="line">{{ line }}</span></h2>
          <p class="cl-note">{{ t("page.landing.results.note") }}</p>
        </header>
        <AttributionResult />
      </section>

      <section class="cl-section">
        <header id="trust" class="cl-head cl-head--left">
          <span class="cl-index">{{ t("page.landing.trust.index") }}</span>
          <h2 class="cl-h2"><span v-for="line in trustTitleLines" :key="line">{{ line }}</span></h2>
          <p class="cl-note">{{ t("page.landing.trust.note") }}</p>
        </header>
        <ol class="cl-gates">
          <li v-for="(gate, index) in trustGates" :key="gate.name" class="cl-gate">
            <div class="cl-gate-top">
              <span class="cl-gate-num">0{{ index + 1 }}</span>
              <span class="cl-gate-icon" aria-hidden="true">
                <svg viewBox="0 0 20 20" width="20" height="20">
                  <path
                    v-if="gate.icon === 'evidence'"
                    d="M4 3.5h8l4 4v9H4zM12 3.5v4h4M7 11h6M7 14h4"
                    fill="none" stroke="currentColor" stroke-width="1.3"
                  />
                  <path
                    v-else-if="gate.icon === 'confirm'"
                    d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM6.5 10l2.2 2.2 4.8-5"
                    fill="none" stroke="currentColor" stroke-width="1.3"
                  />
                  <path
                    v-else-if="gate.icon === 'fallback'"
                    d="m10 3 7 4-7 4-7-4zM3 11l7 4 7-4M3 15l7 4 7-4"
                    fill="none" stroke="currentColor" stroke-width="1.3"
                  />
                  <path
                    v-else
                    d="M10 2.5 16 5v4.5c0 4-2.4 6.6-6 8-3.6-1.4-6-4-6-8V5zM7 10l2 2 4-4"
                    fill="none" stroke="currentColor" stroke-width="1.3"
                  />
                </svg>
              </span>
            </div>
            <h3>{{ gate.name }}</h3>
            <p class="cl-gate-plain">{{ gate.plain }}</p>
            <p class="cl-gate-desc">{{ gate.desc }}</p>
          </li>
        </ol>
        <p class="cl-gate-summary">
          {{ t("page.landing.trust.summary") }}
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
          </svg>
        </p>
      </section>

      <section class="cl-section">
        <header id="responsibilities" class="cl-head cl-head--left">
          <span class="cl-index">{{ t("page.landing.responsibilities.index") }}</span>
          <h2 class="cl-h2"><span v-for="line in responsibilityTitleLines" :key="line">{{ line }}</span></h2>
          <p class="cl-note">{{ t("page.landing.responsibilities.note") }}</p>
        </header>
        <ResponsibilityCards />
      </section>

      <section class="cl-section cl-section--band">
        <header id="compare" class="cl-head cl-head--left">
          <span class="cl-index">{{ t("page.landing.compare.index") }}</span>
          <h2 class="cl-h2">{{ t("page.landing.compare.title") }}</h2>
          <p class="cl-note">{{ t("page.landing.compare.note") }}</p>
        </header>
        <div class="cl-compare-table-wrap">
          <table class="cl-compare-table">
            <thead>
              <tr>
                <th scope="col"><span class="cl-sr">{{ t("page.landing.compare.dimensionAria") }}</span></th>
                <th
                  v-for="(column, index) in compareColumns"
                  :key="column"
                  scope="col"
                  :class="{ 'is-us': index === 2 }"
                >{{ column }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in compareRows" :key="row.k">
                <th scope="row">{{ row.k }}</th>
                <td v-for="(value, index) in row.v" :key="index" :class="{ 'is-us': index === 2 }">{{ value }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="cl-compare-cards">
          <article
            v-for="(column, index) in compareColumns"
            :key="column"
            class="cl-compare-card"
            :class="{ 'is-us': index === 2 }"
          >
            <h3>{{ column }}</h3>
            <dl>
              <div v-for="row in compareRows" :key="row.k">
                <dt>{{ row.k }}</dt>
                <dd>{{ row.v[index] }}</dd>
              </div>
            </dl>
          </article>
        </div>
        <p class="cl-compare-conclusion">{{ t("page.landing.compare.conclusion") }}</p>
      </section>

      <section class="cl-section cl-dev">
        <span id="dev" class="cl-anchor" aria-hidden="true" />
        <header class="cl-head cl-head--sticky">
          <span class="cl-index">{{ t("page.landing.dev.index") }}</span>
          <h2 class="cl-h2"><span v-for="line in devTitleLines" :key="line">{{ line }}</span></h2>
          <p class="cl-note">{{ t("page.landing.dev.note") }}</p>
          <ul class="cl-points">
            <li v-for="point in devPoints" :key="point">
              <svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true">
                <path d="m3 9 4 4 8-8" fill="none" stroke="currentColor" stroke-width="1.5" />
              </svg>
              <span>{{ point }}</span>
            </li>
          </ul>
          <a class="cl-btn cl-btn--ghost" :href="GITHUB_URL" target="_blank" rel="noopener">
            {{ t("page.landing.dev.github") }}
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M3 9 9 3M4 3h5v5" fill="none" stroke="currentColor" stroke-width="1.2" />
            </svg>
          </a>
        </header>
        <div class="cl-dev-visual">
          <div class="cl-code">
            <div class="cl-code-head">
              <span>{{ t("page.landing.dev.codeLabel") }}</span>
              <button class="cl-copy" type="button" @click="copyCode">
                {{
                  copyState === "copied"
                    ? t("page.landing.dev.copied")
                    : copyState === "error"
                      ? t("page.landing.dev.copyError")
                      : t("page.landing.dev.copy")
                }}
              </button>
              <span class="cl-sr" aria-live="polite">
                {{ copyState === "copied" ? t("page.landing.dev.copiedAnnouncement") : copyState === "error" ? t("page.landing.dev.copyError") : "" }}
              </span>
            </div>
            <pre><code>{{ t("page.landing.dev.code") }}</code></pre>
          </div>
          <ol class="cl-chain">
            <li v-for="(item, index) in devChain" :key="item.label">
              <span class="cl-chain-num">0{{ index + 1 }}</span>
              <span class="cl-chain-label">{{ item.label }}</span>
              <strong>{{ item.value }}</strong>
            </li>
          </ol>
        </div>
      </section>

      <section class="cl-section cl-section--band">
        <span id="faq" class="cl-anchor" aria-hidden="true" />
        <div class="cl-faq-layout">
          <header class="cl-head cl-head--sticky">
            <span class="cl-index">{{ t("page.landing.faq.index") }}</span>
            <h2 class="cl-h2">{{ t("page.landing.faq.title") }}</h2>
            <p class="cl-note">{{ t("page.landing.faq.note") }}</p>
            <a class="cl-faq-link" :href="GITHUB_URL" target="_blank" rel="noopener">
              {{ t("page.landing.faq.ask") }}
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                <path d="M3 9 9 3M4 3h5v5" fill="none" stroke="currentColor" stroke-width="1.2" />
              </svg>
            </a>
          </header>
          <div class="cl-faq">
            <details v-for="item in faqItems" :key="item.q">
              <summary>{{ item.q }}</summary>
              <p>{{ item.a }}</p>
            </details>
          </div>
        </div>
      </section>

      <section class="cl-final">
        <div class="cl-final-inner">
          <div>
            <h2><span v-for="line in finalTitleLines" :key="line">{{ line }}</span></h2>
            <p>{{ isDemo ? t("page.landing.finalCta.note") : t("page.landing.finalCta.noteSelfHosted") }}</p>
          </div>
          <div class="cl-final-actions">
            <template v-if="isDemo">
              <button class="cl-btn cl-btn--inverse" type="button" :disabled="entering" @click="enterAs('admin')">
                {{ t("page.landing.finalCta.admin") }}
              </button>
              <button class="cl-btn cl-btn--inverse-outline" type="button" :disabled="entering" @click="enterAs('member')">
                {{ t("page.landing.finalCta.member") }}
              </button>
            </template>
            <template v-else>
              <button class="cl-btn cl-btn--inverse" type="button" @click="onPrimary">{{ primaryLabel }}</button>
              <a class="cl-btn cl-btn--inverse-outline" :href="GITHUB_URL" target="_blank" rel="noopener">
                {{ t("page.landing.finalCta.github") }}
              </a>
            </template>
            <p class="cl-final-note">
              {{ isDemo ? t("page.landing.finalCta.reset") : t("page.landing.finalCta.selfHostedNote") }}
            </p>
          </div>
        </div>
      </section>
    </main>

    <footer class="cl-footer">
      <div class="cl-footer-inner">
        <span class="cl-footer-brand"><BrandLockup /></span>
        <div class="cl-footer-meta">
          <a :href="GITHUB_URL" target="_blank" rel="noopener">{{ t("page.landing.footer.github") }}</a>
          <span aria-hidden="true">·</span>
          <span>{{ t("page.landing.footer.license") }}</span>
          <template v-if="demoStore.demo">
            <span aria-hidden="true">·</span>
            <span>{{ t("page.landing.finalCta.reset") }}</span>
          </template>
        </div>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.cl-landing {
  min-height: 100vh;
  overflow-x: clip;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  scroll-behavior: smooth;
}

:global(body:has(.cl-landing)) {
  margin: 0;
}

.cl-landing a {
  color: inherit;
}

.cl-landing :focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}

.cl-nav {
  position: sticky;
  top: 0;
  z-index: 30;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
  transition:
    border-color var(--motion),
    background var(--motion);
}

.cl-nav.is-scrolled {
  background: var(--surface);
}

.cl-nav-inner {
  display: flex;
  align-items: center;
  gap: 28px;
  max-width: 1120px;
  height: 56px;
  margin: 0 auto;
  padding: 0 24px;
}

.cl-brand {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
}

.cl-brand :deep(.brand-lockup__logo) {
  height: 20px;
}

.cl-links {
  display: flex;
  align-items: center;
  gap: 24px;
  margin-right: auto;
}

.cl-links a,
.cl-gh {
  color: var(--text-muted);
  font-size: 13px;
  text-decoration: none;
  transition: color var(--motion);
}

.cl-links a:hover,
.cl-gh:hover {
  color: var(--text);
}

.cl-nav-actions {
  display: flex;
  align-items: center;
  gap: 14px;
}

.cl-gh {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.cl-section,
.cl-facts,
.cl-footer-inner {
  max-width: 1120px;
  margin: 0 auto;
  padding-right: 24px;
  padding-left: 24px;
}

.cl-section,
.cl-facts {
  box-sizing: border-box;
}

.cl-section {
  padding-top: 72px;
  padding-bottom: 72px;
}

.cl-section--band {
  position: relative;
  z-index: 0;
  isolation: isolate;
}

.cl-section--band::before {
  position: absolute;
  z-index: -1;
  inset: 0 50% 0 auto;
  width: 100vw;
  transform: translateX(50%);
  border-block: 1px solid var(--line);
  background: var(--surface);
  content: "";
}

.cl-index {
  display: inline-block;
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
}

.cl-h2 {
  margin: 10px 0 0;
  color: var(--text);
  font-size: clamp(26px, 2.6vw, 34px);
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.15;
}

.cl-h2 span {
  display: block;
}

.cl-note {
  max-width: 620px;
  margin: 14px 0 0;
  color: var(--text-muted);
  font-size: 15px;
  line-height: 1.7;
  text-wrap: pretty;
}

.cl-head {
  max-width: 720px;
  margin-bottom: 32px;
  scroll-margin-top: 80px;
}

.cl-head--left {
  max-width: 760px;
}

.cl-head--sticky {
  position: sticky;
  top: 88px;
  align-self: start;
}

.cl-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.cl-hero {
  box-sizing: border-box;
  max-width: 1120px;
  margin: 24px auto 0;
}

.cl-hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.06fr) minmax(0, 0.94fr);
  align-items: center;
  gap: 48px;
  padding: 48px 40px 40px;
}

.cl-hero-copy {
  min-width: 0;
}

.cl-eyebrow {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 18px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
}

.cl-eyebrow-rule {
  width: 26px;
  height: 1px;
  background: var(--accent);
}

.cl-h1 {
  margin: 0;
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1.1;
}

.cl-h1-line {
  display: block;
  color: var(--text);
  font-size: clamp(36px, 4vw, 56px);
}

.cl-h1-line--lead {
  margin-bottom: 6px;
  color: var(--text-muted);
  font-size: clamp(18px, 1.6vw, 23px);
  font-weight: 500;
  letter-spacing: -0.01em;
  line-height: 1.3;
}

.cl-lead {
  max-width: 540px;
  margin: 20px 0 0;
  color: var(--text-muted);
  font-size: 15px;
  line-height: 1.7;
  text-wrap: pretty;
}

.cl-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 20px;
  margin-top: 28px;
}

.cl-btn {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 40px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.01em;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  transition:
    background var(--motion),
    border-color var(--motion),
    color var(--motion);
}

.cl-btn:disabled {
  opacity: 0.7;
  cursor: wait;
}

.cl-btn--primary {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.cl-btn--primary:hover:not(:disabled) {
  border-color: var(--accent-fill-hover);
  background: var(--accent-fill-hover);
}

.cl-btn--ghost {
  border-color: var(--line-strong);
  background: transparent;
  color: var(--text);
}

.cl-btn--ghost:hover {
  background: var(--surface-hover);
}

.cl-btn--inverse {
  border-color: var(--on-accent);
  background: var(--on-accent);
  color: var(--accent-fill);
}

.cl-btn--inverse:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--on-accent) 82%, transparent);
  background: color-mix(in srgb, var(--on-accent) 82%, transparent);
}

.cl-btn--inverse-outline {
  border-color: color-mix(in srgb, var(--on-accent) 38%, transparent);
  background: transparent;
  color: var(--on-accent);
}

.cl-btn--inverse-outline:hover {
  border-color: color-mix(in srgb, var(--on-accent) 65%, transparent);
  background: color-mix(in srgb, var(--on-accent) 10%, transparent);
}

.cl-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 6px 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
}

.cl-link svg {
  color: var(--accent);
  transition: transform var(--motion);
}

.cl-link:hover svg {
  transform: translateX(3px);
}

.cl-hint {
  margin: 14px 0 0;
  color: var(--text-faint);
  font-size: 12px;
}

.cl-error {
  margin: 10px 0 0;
  color: var(--danger);
  font-size: 13px;
}

.cl-proof {
  align-self: center;
}

.cl-facts {
  margin-top: 28px;
  padding-bottom: 28px;
}

.cl-facts-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.cl-fact {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 16px 20px;
  border-left: 1px solid var(--line);
}

.cl-fact:first-child {
  border-left: 0;
  padding-left: 0;
}

.cl-fact-value {
  order: 1;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.cl-fact-label {
  order: 2;
  margin-top: 6px;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.cl-fact-note {
  order: 3;
  margin: 3px 0 0;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.5;
}

.cl-facts-note {
  margin: 10px 0 0;
  color: var(--text-faint);
  font-size: 11px;
  text-align: right;
}

.cl-problem {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 0.82fr) minmax(0, 1.18fr);
  gap: 56px;
  align-items: start;
}

.cl-anchor {
  position: absolute;
  top: 72px;
  width: 1px;
  height: 1px;
  pointer-events: none;
  scroll-margin-top: 88px;
}

.cl-problem-list {
  display: flex;
  flex-direction: column;
}

.cl-problem-row {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) minmax(0, 1fr);
  gap: 28px;
  padding: 28px 0;
  border-top: 1px solid var(--line);
}

.cl-problem-row:first-child {
  padding-top: 0;
  border-top: 0;
}

.cl-row-index {
  padding-top: 4px;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.cl-kicker {
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.05em;
}

.cl-kicker--danger {
  color: var(--danger);
}

.cl-pain h3,
.cl-fix h3 {
  margin: 8px 0 7px;
  color: var(--text);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.35;
}

.cl-pain p,
.cl-fix p {
  margin: 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.7;
  text-wrap: pretty;
}

.cl-fix {
  padding-left: 28px;
  border-left: 1px solid var(--line);
}

.cl-gates {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 28px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cl-gate {
  min-width: 0;
  padding-top: 20px;
  border-top: 1px solid var(--line-strong);
}

.cl-gate-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.cl-gate-num {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.cl-gate-icon {
  display: inline-flex;
  color: var(--accent);
}

.cl-gate h3 {
  margin: 24px 0 4px;
  color: var(--text);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.cl-gate-plain {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.cl-gate-desc {
  margin: 12px 0 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.7;
  text-wrap: pretty;
}

.cl-gate-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 40px 0 0;
  padding-top: 20px;
  border-top: 1px solid var(--line);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 13px;
}

.cl-gate-summary svg {
  color: var(--accent);
}

.cl-compare-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--bg);
}

.cl-compare-table {
  width: 100%;
  min-width: 560px;
  border-collapse: collapse;
  font-size: 13px;
}

.cl-compare-table th,
.cl-compare-table td {
  padding: 12px 16px;
  border-top: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
}

.cl-compare-table thead th {
  border-top: 0;
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
}

.cl-compare-table tbody th {
  width: 130px;
  color: var(--text-muted);
  font-weight: 500;
}

.cl-compare-table td {
  color: var(--text-muted);
}

.cl-compare-table .is-us {
  background: color-mix(in srgb, var(--accent) 6%, transparent);
  color: var(--text);
  font-weight: 500;
}

.cl-compare-table thead .is-us {
  color: var(--accent);
}

.cl-compare-cards {
  display: none;
}

.cl-compare-conclusion {
  margin: 18px 0 0;
  color: var(--text-muted);
  font-size: 14px;
}

.cl-dev {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 56px;
  align-items: start;
}

.cl-dev .cl-head {
  max-width: 100%;
  margin-bottom: 0;
}

.cl-points {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin: 28px 0 24px;
  padding: 0;
  list-style: none;
}

.cl-points li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  color: var(--text);
  font-size: 14px;
  line-height: 1.6;
}

.cl-points svg {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--success);
}

.cl-dev-visual {
  display: grid;
  gap: 16px;
}

.cl-code {
  overflow: hidden;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.cl-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
}

.cl-copy {
  min-height: 24px;
  padding: 2px 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-family: var(--font-sans);
  font-size: 11px;
  cursor: pointer;
}

.cl-copy:hover {
  border-color: var(--line-strong);
  color: var(--text);
}

.cl-code pre {
  margin: 0;
  padding: 16px;
  overflow-x: auto;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.8;
}

.cl-chain {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--bg);
  list-style: none;
}

.cl-chain li {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 14px;
  border-left: 1px solid var(--line);
}

.cl-chain li:first-child {
  border-left: 0;
}

.cl-chain-num {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
}

.cl-chain-label {
  color: var(--text-faint);
  font-size: 11px;
}

.cl-chain strong {
  overflow: hidden;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-faq-layout {
  display: grid;
  grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr);
  gap: 56px;
  align-items: start;
}

.cl-faq-layout .cl-head {
  max-width: 100%;
  margin-bottom: 0;
}

.cl-faq-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 20px;
  color: var(--accent);
  font-size: 13px;
  text-decoration: none;
}

.cl-faq-link:hover {
  color: var(--accent-strong);
}

.cl-faq {
  border-top: 1px solid var(--line);
}

.cl-faq details {
  border-bottom: 1px solid var(--line);
}

.cl-faq summary {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  padding: 18px 2px;
  color: var(--text);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.45;
  list-style: none;
  cursor: pointer;
}

.cl-faq summary::-webkit-details-marker {
  display: none;
}

.cl-faq summary::after {
  flex-shrink: 0;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 400;
  content: "+";
}

.cl-faq details[open] summary::after {
  content: "−";
}

.cl-faq details p {
  max-width: 660px;
  margin: 0;
  padding: 0 2px 20px;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.75;
  text-wrap: pretty;
}

.cl-final {
  background: var(--accent-fill);
  color: var(--on-accent);
}

.cl-final-inner {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
  align-items: center;
  gap: 48px;
  max-width: 1120px;
  margin: 0 auto;
  padding: 56px 24px;
}

.cl-final h2 {
  margin: 0;
  font-size: clamp(26px, 2.8vw, 34px);
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.18;
}

.cl-final h2 span {
  display: block;
}

.cl-final p {
  max-width: 540px;
  margin: 14px 0 0;
  color: color-mix(in srgb, var(--on-accent) 92%, transparent);
  font-size: 15px;
  line-height: 1.7;
}

.cl-final-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
}

.cl-final-note {
  flex-basis: 100%;
  margin: 4px 0 0;
  color: color-mix(in srgb, var(--on-accent) 92%, transparent);
  font-family: var(--font-mono);
  font-size: 11px;
  text-align: right;
}

.cl-footer {
  border-top: 1px solid var(--line);
}

.cl-footer-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  min-height: 64px;
  color: var(--text-faint);
  font-size: 12px;
}

.cl-footer-brand {
  display: inline-flex;
}

.cl-footer-brand :deep(.brand-lockup__logo) {
  height: 16px;
}

.cl-footer-meta {
  display: flex;
  gap: 8px;
}

.cl-footer-meta a {
  text-decoration: none;
}

.cl-footer-meta a:hover {
  color: var(--text);
}

@media (max-width: 1279px) {
  .cl-links {
    gap: 18px;
  }

  .cl-hero-grid {
    gap: 36px;
    padding: 40px 32px 32px;
  }

  .cl-problem,
  .cl-dev,
  .cl-faq-layout {
    gap: 48px;
  }

  .cl-gates {
    gap: 20px;
  }
}

@media (max-width: 959px) {
  .cl-links,
  .cl-gh {
    display: none;
  }

  .cl-nav-inner {
    justify-content: space-between;
  }

  .cl-nav-actions {
    margin-left: auto;
  }

  .cl-hero-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 32px;
    padding: 32px 24px;
  }

  .cl-proof {
    max-width: 620px;
  }

  .cl-facts-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .cl-fact:nth-child(3) {
    border-left: 0;
    padding-left: 0;
  }

  .cl-fact:nth-child(n + 3) {
    border-top: 1px solid var(--line);
  }

  .cl-problem,
  .cl-dev,
  .cl-faq-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 36px;
  }

  .cl-head--sticky {
    position: static;
  }

  .cl-gates {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 28px 20px;
  }

  .cl-dev .cl-head,
  .cl-faq-layout .cl-head {
    max-width: 720px;
  }

  .cl-final-inner {
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
    padding-top: 52px;
    padding-bottom: 52px;
  }

  .cl-final-actions {
    justify-content: flex-start;
  }

  .cl-final-note {
    text-align: left;
  }
}

@media (max-width: 639px) {
  .cl-nav-inner {
    height: 56px;
    padding: 0 16px;
  }

  .cl-section,
  .cl-facts,
  .cl-footer-inner {
    padding-right: 16px;
    padding-left: 16px;
  }

  .cl-hero {
    margin-top: 16px;
  }

  .cl-hero-grid {
    padding: 24px 16px;
  }

  .cl-h1-line {
    font-size: clamp(30px, 7.5vw, 40px);
  }

  .cl-h1-line--lead {
    font-size: 20px;
  }

  .cl-lead {
    font-size: 16px;
  }

  .cl-actions {
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }

  .cl-btn {
    width: 100%;
  }

  .cl-link {
    justify-content: center;
  }

  .cl-facts {
    margin-top: 16px;
    padding-bottom: 20px;
  }

  .cl-fact {
    padding: 16px;
  }

  .cl-fact:first-child,
  .cl-fact:nth-child(3) {
    padding-left: 16px;
  }

  .cl-fact-value {
    font-size: 22px;
  }

  .cl-facts-note {
    text-align: left;
  }

  .cl-section {
    padding-top: 64px;
    padding-bottom: 64px;
  }

  .cl-anchor {
    top: 64px;
  }

  .cl-h2 {
    font-size: 28px;
  }

  .cl-problem-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    padding: 22px 0;
  }

  .cl-row-index {
    display: none;
  }

  .cl-fix {
    padding-top: 18px;
    padding-left: 0;
    border-top: 1px dashed var(--line-strong);
    border-left: 0;
  }

  .cl-pain h3,
  .cl-fix h3 {
    font-size: 18px;
  }

  .cl-gates {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .cl-gate {
    padding: 20px 0;
    border-top: 1px solid var(--line);
  }

  .cl-gate:first-child {
    border-top: 1px solid var(--line-strong);
  }

  .cl-gate h3 {
    margin-top: 14px;
  }

  .cl-gate-summary {
    margin-top: 20px;
    font-size: 12px;
  }

  .cl-compare-table-wrap {
    display: none;
  }

  .cl-compare-cards {
    display: grid;
    gap: 12px;
  }

  .cl-compare-card {
    padding: 18px;
    border: 1px solid var(--line);
    background: var(--surface);
  }

  .cl-compare-card.is-us {
    border-color: color-mix(in srgb, var(--accent) 34%, var(--line));
    border-top: 2px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 4%, var(--surface));
  }

  .cl-compare-card h3 {
    margin: 0 0 12px;
    color: var(--text);
    font-size: 17px;
    font-weight: 600;
  }

  .cl-compare-card.is-us h3 {
    color: var(--accent);
  }

  .cl-compare-card dl {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
  }

  .cl-compare-card dl > div {
    display: grid;
    grid-template-columns: 82px minmax(0, 1fr);
    gap: 12px;
    align-items: baseline;
  }

  .cl-compare-card dt {
    color: var(--text-faint);
    font-family: var(--font-mono);
    font-size: 10px;
  }

  .cl-compare-card dd {
    margin: 0;
    color: var(--text-muted);
    font-size: 13px;
    line-height: 1.6;
  }

  .cl-chain {
    grid-template-columns: minmax(0, 1fr);
  }

  .cl-chain li {
    border-top: 1px solid var(--line);
    border-left: 0;
  }

  .cl-chain li:first-child {
    border-top: 0;
  }

  .cl-chain strong {
    white-space: normal;
  }

  .cl-faq summary {
    font-size: 15px;
  }

  .cl-final-inner {
    padding: 44px 16px;
  }

  .cl-final-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .cl-final-note {
    text-align: center;
  }

  .cl-footer-inner {
    padding-top: 16px;
    padding-bottom: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cl-landing {
    scroll-behavior: auto;
  }

  .cl-link svg,
  .cl-nav,
  .cl-btn {
    transition: none;
  }
}
</style>
