<script setup lang="ts">
import { computed } from "vue";
import AppSkeleton from "./AppSkeleton.vue";
import EmptyState from "./EmptyState.vue";
import ErrorState from "./ErrorState.vue";
import { resolveTableState } from "../utils/ui";

export interface DataTableColumn {
  key: string;
  label: string;
  hiddenOnPhone?: boolean;
}

const props = withDefaults(
  defineProps<{
    columns: DataTableColumn[];
    rows: Record<string, unknown>[];
    rowKey?: string;
    loading?: boolean;
    error?: string | null;
    emptyTitle?: string;
    emptyText?: string;
    emptyDescription?: string;
    errorTitle?: string;
    retryLabel?: string;
    selectable?: boolean;
    selected?: string[];
    skeletonRows?: number;
  }>(),
  {
    rowKey: "id",
    loading: false,
    error: null,
    emptyTitle: "暂无数据",
    emptyText: "",
    emptyDescription: "",
    errorTitle: "加载失败",
    retryLabel: "重试",
    selectable: false,
    selected: () => [],
    skeletonRows: 5,
  },
);

const emit = defineEmits<{
  "row-click": [row: Record<string, unknown>];
  "update:selected": [ids: string[]];
  retry: [];
}>();

const state = computed(() =>
  resolveTableState({
    loading: props.loading,
    error: props.error,
    rowCount: props.rows.length,
  }),
);

function keyOf(row: Record<string, unknown>): string {
  const value = row[props.rowKey];
  return typeof value === "string" ? value : String(value ?? "");
}

function isSelected(row: Record<string, unknown>): boolean {
  return props.selected.includes(keyOf(row));
}

function toggle(row: Record<string, unknown>): void {
  const key = keyOf(row);
  const next = isSelected(row)
    ? props.selected.filter((id) => id !== key)
    : [...props.selected, key];
  emit("update:selected", next);
}

function allSelected(): boolean {
  return (
    props.rows.length > 0 &&
    props.rows.every((row) => isSelected(row))
  );
}

function toggleAll(): void {
  emit(
    "update:selected",
    allSelected() ? [] : props.rows.map((row) => keyOf(row)),
  );
}
</script>

<template>
  <div class="data-table">
    <AppSkeleton v-if="state === 'loading'" :rows="skeletonRows" variant="table" />

    <ErrorState
      v-else-if="state === 'error'"
      :title="errorTitle"
      :message="error ?? ''"
      :retry-label="retryLabel"
      @retry="emit('retry')"
    />

    <EmptyState
      v-else-if="state === 'empty'"
      :title="emptyText || emptyTitle"
      :description="emptyDescription"
    >
      <template v-if="$slots.emptyActions" #actions>
        <slot name="emptyActions" />
      </template>
    </EmptyState>

    <template v-else>
      <div class="data-table__desktop">
        <table class="data-table__table">
          <thead>
            <tr>
              <th v-if="selectable" class="data-table__select" scope="col">
                <input
                  type="checkbox"
                  :checked="allSelected()"
                  aria-label="全选"
                  @change="toggleAll"
                />
              </th>
              <th v-for="column in columns" :key="column.key" scope="col">
                {{ column.label }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="keyOf(row)"
              :class="{ 'data-table__row--selected': isSelected(row) }"
              @click="emit('row-click', row)"
            >
              <td v-if="selectable" class="data-table__select" @click.stop>
                <input
                  type="checkbox"
                  :checked="isSelected(row)"
                  :aria-label="`选择 ${keyOf(row)}`"
                  @change="toggle(row)"
                />
              </td>
              <td v-for="column in columns" :key="column.key">
                <slot
                  :name="'cell-' + column.key"
                  :row="row"
                  :value="row[column.key]"
                >
                  {{ row[column.key] }}
                </slot>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="data-table__cards">
        <article
          v-for="row in rows"
          :key="keyOf(row)"
          class="data-table__card"
          @click="emit('row-click', row)"
        >
          <div v-if="selectable" class="data-table__card-select" @click.stop>
            <label>
              <input
                type="checkbox"
                :checked="isSelected(row)"
                @change="toggle(row)"
              />
              选择
            </label>
          </div>
          <dl>
            <template v-for="column in columns" :key="column.key">
              <div v-if="!column.hiddenOnPhone" class="data-table__field">
                <dt>{{ column.label }}</dt>
                <dd>
                  <slot
                    :name="'cell-' + column.key"
                    :row="row"
                    :value="row[column.key]"
                  >
                    {{ row[column.key] }}
                  </slot>
                </dd>
              </div>
            </template>
          </dl>
        </article>
      </div>
    </template>
  </div>
</template>

<style scoped>
.data-table {
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--surface);
  overflow: hidden;
}

.data-table__desktop {
  overflow-x: auto;
}

.data-table__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.86rem;
}

.data-table__table th,
.data-table__table td {
  padding: 0.6rem 0.75rem;
  border-bottom: 1px solid var(--line);
  text-align: left;
  vertical-align: middle;
}

.data-table__table th {
  background: var(--surface-raised);
  color: var(--text-muted);
  font-size: 0.74rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.data-table__table tbody tr:last-child td {
  border-bottom: none;
}

.data-table__table tbody tr:hover td {
  background: var(--surface-hover);
}

.data-table__row--selected td {
  background: var(--accent-soft);
}

.data-table__select {
  width: 2.4rem;
  text-align: center;
}

.data-table__cards {
  display: none;
}

.data-table__card {
  padding: 0.8rem 0.9rem;
  border-bottom: 1px solid var(--line);
}

.data-table__card:last-child {
  border-bottom: none;
}

.data-table__card dl {
  margin: 0;
  display: grid;
  gap: 0.35rem;
}

.data-table__field {
  display: grid;
  grid-template-columns: 6.5rem minmax(0, 1fr);
  gap: 0.5rem;
}

.data-table__field dt {
  color: var(--text-faint);
  font-size: 0.75rem;
}

.data-table__field dd {
  margin: 0;
  font-size: 0.86rem;
}

.data-table__card-select {
  margin-bottom: 0.4rem;
  font-size: 0.78rem;
  color: var(--text-muted);
}

@media (max-width: 639px) {
  .data-table {
    border: none;
    background: transparent;
  }

  .data-table__desktop {
    display: none;
  }

  .data-table__cards {
    display: grid;
    gap: 0.5rem;
  }

  .data-table__card {
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
}
</style>
