<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { apiAction } from "../../api/actions";
import { ApiError } from "../../api/client";
import UiBadge from "../../ui/UiBadge.vue";
import AppButton from "../../ui/AppButton.vue";
import UiCard from "../../ui/UiCard.vue";
import UiInput from "../../ui/UiInput.vue";
import DataTable from "../../ui/DataTable.vue";

type LinkType = "queryjudge" | "rulepilot" | "trafficlab";

interface SisterLink {
  id: string;
  type: LinkType;
  name: string;
  endpoint: string | null;
  has_token: boolean;
  config: Record<string, unknown>;
  enabled: boolean;
}

interface CreatedToken {
  id: string;
  name: string;
  prefix: string;
  token: string;
}

const LINK_TYPES: LinkType[] = ["queryjudge", "rulepilot", "trafficlab"];

const KNOWN_ERRORS = new Set([
  "forbidden",
  "not_found",
  "invalid_params",
  "encryption_not_configured",
  "payload_mismatch",
]);

const { t } = useI18n();

const links = ref<SisterLink[]>([]);
const loading = ref(false);
const errorKey = ref<string | null>(null);
const noticeKey = ref<string | null>(null);
const submitting = ref(false);
const deletingId = ref<string | null>(null);

const formOpen = ref(false);
const editingId = ref<string | null>(null);
const formErrorKey = ref<string | null>(null);
const form = reactive({
  type: "queryjudge" as LinkType,
  name: "",
  endpoint: "",
  token: "",
  enabled: true,
  projectId: "",
  defaultMaxScore: "1.5",
  allDecisions: false,
  autoCloseVerified: false,
});

const tokenName = ref("");
const creatingToken = ref(false);
const createdToken = ref<CreatedToken | null>(null);
const copied = ref(false);

const columns = computed(() => [
  { key: "type", label: t("page.integrations.columns.type") },
  { key: "name", label: t("page.integrations.columns.name") },
  { key: "endpoint", label: t("page.integrations.columns.endpoint") },
  { key: "token", label: t("page.integrations.columns.token") },
  { key: "enabled", label: t("page.integrations.columns.enabled") },
  { key: "actions", label: t("page.integrations.columns.actions") },
]);

function errorKeyFor(error: unknown): string {
  if (error instanceof ApiError && KNOWN_ERRORS.has(error.code)) {
    return `page.integrations.errors.${error.code}`;
  }
  return "page.integrations.errors.generic";
}

function typeLabel(type: LinkType): string {
  return t(`page.integrations.types.${type}`);
}

function configText(link: SisterLink): string {
  if (link.type === "queryjudge") {
    const project = link.config.project_id;
    const maxScore = link.config.default_max_score;
    return [
      typeof project === "string" ? `project_id=${project}` : null,
      typeof maxScore === "number" ? `max_score=${maxScore}` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(" · ");
  }
  if (link.type === "trafficlab") {
    return [
      link.config.all_decisions === true ? "all_decisions" : null,
      link.config.auto_close_verified === true ? "auto_close_verified" : null,
    ]
      .filter((part): part is string => part !== null)
      .join(" · ");
  }
  return "";
}

async function loadLinks(): Promise<void> {
  loading.value = true;
  errorKey.value = null;
  try {
    links.value = await apiAction<SisterLink[]>("sisterLink.list", {});
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    loading.value = false;
  }
}

function openCreate(type: LinkType): void {
  editingId.value = null;
  form.type = type;
  form.name = "";
  form.endpoint = "";
  form.token = "";
  form.enabled = true;
  form.projectId = "";
  form.defaultMaxScore = "1.5";
  form.allDecisions = false;
  form.autoCloseVerified = false;
  formErrorKey.value = null;
  formOpen.value = true;
}

function openEdit(link: SisterLink): void {
  editingId.value = link.id;
  form.type = link.type;
  form.name = link.name;
  form.endpoint = link.endpoint ?? "";
  form.token = "";
  form.enabled = link.enabled;
  form.projectId =
    typeof link.config.project_id === "string" ? link.config.project_id : "";
  form.defaultMaxScore =
    typeof link.config.default_max_score === "number"
      ? String(link.config.default_max_score)
      : "1.5";
  form.allDecisions = link.config.all_decisions === true;
  form.autoCloseVerified = link.config.auto_close_verified === true;
  formErrorKey.value = null;
  formOpen.value = true;
}

function closeForm(): void {
  if (submitting.value) return;
  formOpen.value = false;
}

function buildConfig(): Record<string, unknown> {
  if (form.type === "queryjudge") {
    const config: Record<string, unknown> = {
      project_id: form.projectId.trim(),
    };
    const maxScore = Number(form.defaultMaxScore);
    if (Number.isFinite(maxScore) && maxScore > 0) {
      config.default_max_score = maxScore;
    }
    return config;
  }
  if (form.type === "trafficlab") {
    return {
      all_decisions: form.allDecisions,
      auto_close_verified: form.autoCloseVerified,
    };
  }
  return {};
}

async function submitForm(): Promise<void> {
  if (submitting.value) return;
  formErrorKey.value = null;

  const name = form.name.trim();
  const endpoint = form.endpoint.trim();
  if (name === "") {
    formErrorKey.value = "page.integrations.form.required";
    return;
  }
  if (form.type === "queryjudge" && form.projectId.trim() === "") {
    formErrorKey.value = "page.integrations.form.projectIdRequired";
    return;
  }

  submitting.value = true;
  noticeKey.value = null;
  try {
    if (editingId.value === null) {
      const input: Record<string, unknown> = {
        type: form.type,
        name,
        enabled: form.enabled,
        config: buildConfig(),
      };
      if (endpoint !== "") input.endpoint = endpoint;
      if (form.token.trim() !== "") input.token = form.token;
      await apiAction("sisterLink.create", input);
      noticeKey.value = "page.integrations.notices.created";
    } else {
      const input: Record<string, unknown> = {
        id: editingId.value,
        name,
        enabled: form.enabled,
        config: buildConfig(),
      };
      input.endpoint = endpoint === "" ? null : endpoint;
      // An empty token keeps the stored secret; it is never redisplayed.
      if (form.token.trim() !== "") input.token = form.token;
      await apiAction("sisterLink.update", input);
      noticeKey.value = "page.integrations.notices.updated";
    }
    formOpen.value = false;
    await loadLinks();
  } catch (error) {
    formErrorKey.value = errorKeyFor(error);
  } finally {
    submitting.value = false;
  }
}

async function deleteLink(link: SisterLink): Promise<void> {
  if (deletingId.value !== null) return;
  if (!window.confirm(t("page.integrations.confirmDelete", { name: link.name }))) {
    return;
  }
  deletingId.value = link.id;
  errorKey.value = null;
  try {
    await apiAction("sisterLink.delete", { id: link.id });
    noticeKey.value = "page.integrations.notices.deleted";
    await loadLinks();
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    deletingId.value = null;
  }
}

async function createIngestToken(): Promise<void> {
  if (creatingToken.value || tokenName.value.trim() === "") return;
  creatingToken.value = true;
  errorKey.value = null;
  createdToken.value = null;
  copied.value = false;
  try {
    createdToken.value = await apiAction<CreatedToken>("token.create", {
      name: tokenName.value.trim(),
      scopes: ["cases:ingest"],
    });
    tokenName.value = "";
  } catch (error) {
    errorKey.value = errorKeyFor(error);
  } finally {
    creatingToken.value = false;
  }
}

async function copyToken(): Promise<void> {
  if (createdToken.value === null) return;
  try {
    await navigator.clipboard.writeText(createdToken.value.token);
    copied.value = true;
  } catch {
    copied.value = false;
  }
}

onMounted(loadLinks);
</script>

<template>
  <section class="admin-page">
    <header class="admin-page__header">
      <div>
        <h1 class="admin-page__title">{{ t("page.integrations.title") }}</h1>
        <p class="admin-page__subtitle">{{ t("page.integrations.subtitle") }}</p>
      </div>
      <div class="admin-page__actions">
        <AppButton variant="secondary" :disabled="loading" @click="loadLinks">
          {{ t("page.integrations.reload") }}
        </AppButton>
      </div>
    </header>

    <p class="admin-hint">{{ t("page.integrations.hint") }}</p>

    <p v-if="errorKey" class="admin-alert" role="alert">{{ t(errorKey) }}</p>
    <p v-if="noticeKey" class="admin-notice" role="status">{{ t(noticeKey) }}</p>

    <div class="type-actions">
      <AppButton
        v-for="type in LINK_TYPES"
        :key="type"
        variant="secondary"
        :disabled="loading"
        @click="openCreate(type)"
      >
        {{ t("page.integrations.createFor", { type: typeLabel(type) }) }}
      </AppButton>
    </div>

    <DataTable
      :columns="columns"
      :rows="links"
      :empty-text="loading ? t('page.integrations.loading') : t('page.integrations.empty')"
    >
      <template #cell-type="{ row }">
        <UiBadge tone="accent">{{ typeLabel(row.type as LinkType) }}</UiBadge>
      </template>
      <template #cell-endpoint="{ row }">
        <code class="endpoint">{{ row.endpoint ?? "—" }}</code>
        <p v-if="configText(row as unknown as SisterLink)" class="config">
          {{ configText(row as unknown as SisterLink) }}
        </p>
      </template>
      <template #cell-token="{ row }">
        <UiBadge :tone="row.has_token ? 'success' : 'neutral'">
          {{
            row.has_token
              ? t("page.integrations.token.configured")
              : t("page.integrations.token.missing")
          }}
        </UiBadge>
      </template>
      <template #cell-enabled="{ row }">
        <UiBadge :tone="row.enabled ? 'success' : 'neutral'">
          {{
            row.enabled
              ? t("page.integrations.enabled.yes")
              : t("page.integrations.enabled.no")
          }}
        </UiBadge>
      </template>
      <template #cell-actions="{ row }">
        <div class="row-actions">
          <AppButton variant="secondary" @click="openEdit(row as unknown as SisterLink)">
            {{ t("page.integrations.edit") }}
          </AppButton>
          <AppButton
            variant="danger"
            :disabled="deletingId !== null"
            @click="deleteLink(row as unknown as SisterLink)"
          >
            {{
              deletingId === row.id
                ? t("page.integrations.deleting")
                : t("page.integrations.delete")
            }}
          </AppButton>
        </div>
      </template>
    </DataTable>

    <UiCard :title="t('page.integrations.ingestToken.title')">
      <p class="admin-hint">{{ t("page.integrations.ingestToken.subtitle") }}</p>
      <div class="token-form">
        <UiInput
          v-model="tokenName"
          :placeholder="t('page.integrations.ingestToken.namePlaceholder')"
          :disabled="creatingToken"
        />
        <AppButton
          :disabled="creatingToken || tokenName.trim() === ''"
          @click="createIngestToken"
        >
          {{
            creatingToken
              ? t("page.integrations.ingestToken.creating")
              : t("page.integrations.ingestToken.create")
          }}
        </AppButton>
      </div>
      <div v-if="createdToken" class="token-secret" role="status">
        <p class="admin-hint">{{ t("page.integrations.ingestToken.onceHint") }}</p>
        <code class="token-value">{{ createdToken.token }}</code>
        <div class="token-form">
          <AppButton variant="secondary" @click="copyToken">
            {{
              copied
                ? t("page.integrations.ingestToken.copied")
                : t("page.integrations.ingestToken.copy")
            }}
          </AppButton>
          <RouterLink class="manage-link" :to="{ name: 'admin-tokens' }">
            {{ t("page.integrations.ingestToken.manage") }}
          </RouterLink>
        </div>
      </div>
    </UiCard>

    <p class="admin-hint">
      <RouterLink class="manage-link" :to="{ name: 'admin-tokens' }">
        {{ t("page.integrations.manageTokens") }}
      </RouterLink>
    </p>

    <Teleport to="body">
      <div v-if="formOpen" class="modal-backdrop" @click.self="closeForm">
        <div class="modal" role="dialog" aria-modal="true" :aria-label="t('page.integrations.formTitle')">
          <header class="modal__header">
            <h2>
              {{
                editingId === null
                  ? t("page.integrations.createTitle", { type: typeLabel(form.type) })
                  : t("page.integrations.editTitle")
              }}
            </h2>
            <AppButton variant="ghost" @click="closeForm">
              {{ t("page.integrations.close") }}
            </AppButton>
          </header>

          <form class="link-form" @submit.prevent="submitForm">
            <div class="field">
              <label for="link-type">{{ t("page.integrations.form.type") }}</label>
              <select
                id="link-type"
                v-model="form.type"
                class="ui-select"
                :disabled="submitting || editingId !== null"
              >
                <option v-for="type in LINK_TYPES" :key="type" :value="type">
                  {{ typeLabel(type) }}
                </option>
              </select>
            </div>
            <div class="field">
              <label for="link-name">{{ t("page.integrations.form.name") }}</label>
              <UiInput
                id="link-name"
                v-model="form.name"
                :placeholder="t('page.integrations.form.namePlaceholder')"
                :disabled="submitting"
              />
            </div>
            <div class="field field--wide">
              <label for="link-endpoint">{{ t("page.integrations.form.endpoint") }}</label>
              <UiInput
                id="link-endpoint"
                v-model="form.endpoint"
                :placeholder="t('page.integrations.form.endpointPlaceholder')"
                :disabled="submitting"
              />
            </div>
            <div class="field field--wide">
              <label for="link-token">{{ t("page.integrations.form.token") }}</label>
              <UiInput
                id="link-token"
                v-model="form.token"
                type="password"
                autocomplete="new-password"
                :placeholder="t('page.integrations.form.tokenPlaceholder')"
                :disabled="submitting"
              />
              <p class="admin-hint">{{ t("page.integrations.form.tokenHint") }}</p>
            </div>

            <template v-if="form.type === 'queryjudge'">
              <div class="field">
                <label for="link-project-id">
                  {{ t("page.integrations.form.projectId") }}
                </label>
                <UiInput
                  id="link-project-id"
                  v-model="form.projectId"
                  placeholder="proj_01"
                  :disabled="submitting"
                />
              </div>
              <div class="field">
                <label for="link-max-score">
                  {{ t("page.integrations.form.defaultMaxScore") }}
                </label>
                <UiInput
                  id="link-max-score"
                  v-model="form.defaultMaxScore"
                  placeholder="1.5"
                  :disabled="submitting"
                />
              </div>
            </template>

            <template v-if="form.type === 'trafficlab'">
              <label class="checkbox-field field--wide">
                <input v-model="form.allDecisions" type="checkbox" :disabled="submitting" />
                <span>{{ t("page.integrations.form.allDecisions") }}</span>
              </label>
              <label class="checkbox-field field--wide">
                <input
                  v-model="form.autoCloseVerified"
                  type="checkbox"
                  :disabled="submitting"
                />
                <span>{{ t("page.integrations.form.autoCloseVerified") }}</span>
              </label>
            </template>

            <label class="checkbox-field field--wide">
              <input v-model="form.enabled" type="checkbox" :disabled="submitting" />
              <span>{{ t("page.integrations.form.enabled") }}</span>
            </label>

            <p v-if="formErrorKey" class="admin-alert field--wide" role="alert">
              {{ t(formErrorKey) }}
            </p>

            <footer class="modal__footer field--wide">
              <AppButton variant="secondary" :disabled="submitting" @click="closeForm">
                {{ t("page.integrations.cancel") }}
              </AppButton>
              <AppButton type="submit" :disabled="submitting || form.name.trim() === ''">
                {{
                  submitting
                    ? t("page.integrations.form.saving")
                    : t("page.integrations.form.save")
                }}
              </AppButton>
            </footer>
          </form>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.admin-page {
  display: grid;
  gap: 1rem;
}

.admin-page__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.admin-page__title {
  margin: 0;
  font-size: 1.25rem;
}

.admin-page__subtitle {
  margin: 0.35rem 0 0;
  color: var(--fg-muted);
  font-size: 0.9rem;
}

.admin-page__actions,
.type-actions,
.row-actions,
.token-form {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.admin-hint {
  margin: 0;
  color: var(--fg-muted);
  font-size: 0.85rem;
  line-height: 1.5;
}

.admin-alert {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  color: var(--danger);
  font-size: 0.85rem;
}

.admin-notice {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--success);
  border-radius: var(--radius-sm);
  color: var(--success);
  font-size: 0.85rem;
}

.endpoint {
  font-size: 0.82rem;
  overflow-wrap: anywhere;
}

.config {
  margin: 0.25rem 0 0;
  color: var(--fg-muted);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}

.token-form {
  margin-top: 0.6rem;
  align-items: center;
}

.token-secret {
  display: grid;
  gap: 0.5rem;
  margin-top: 0.9rem;
  padding: 0.75rem;
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
}

.token-value {
  font-family: var(--font-mono);
  font-size: 0.8rem;
  overflow-wrap: anywhere;
}

.manage-link {
  color: var(--accent);
  font-size: 0.85rem;
  text-decoration: none;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: rgb(0 0 0 / 60%);
}

.modal {
  width: min(640px, 100%);
  max-height: calc(100vh - 2rem);
  overflow-y: auto;
  padding: 1.25rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: 0 18px 50px rgb(0 0 0 / 45%);
}

.modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.modal__header h2 {
  margin: 0;
  font-size: 1.1rem;
}

.modal__footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}

.link-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.9rem;
  margin-top: 1rem;
}

.field {
  display: grid;
  gap: 0.35rem;
}

.field--wide {
  grid-column: 1 / -1;
}

.field label {
  color: var(--fg-muted);
  font-size: 0.85rem;
}

.checkbox-field {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--fg);
  font-size: 0.9rem;
}

.checkbox-field input {
  accent-color: var(--accent);
}

.ui-select {
  width: 100%;
  min-height: 2.25rem;
  padding: 0 0.7rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}

.ui-select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (max-width: 640px) {
  .link-form {
    grid-template-columns: 1fr;
  }
}
</style>
