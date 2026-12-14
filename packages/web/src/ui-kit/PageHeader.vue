<!-- GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT -->
<script setup lang="ts">
import type { BreadcrumbItem } from "./types";

const props = defineProps<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
  breadcrumbs?: BreadcrumbItem[];
}>();

const emit = defineEmits<{
  navigate: [to: string];
}>();
</script>

<template>
  <header class="sl-page-header">
    <div class="sl-page-header__main">
      <nav
        v-if="props.breadcrumbs && props.breadcrumbs.length > 0"
        class="sl-page-header__breadcrumbs"
        aria-label="面包屑导航"
      >
        <template v-for="(crumb, index) in props.breadcrumbs" :key="`${crumb.label}-${index}`">
          <a
            v-if="crumb.to"
            class="sl-page-header__crumb-link"
            :href="crumb.to"
            @click.prevent="emit('navigate', crumb.to)"
          >
            {{ crumb.label }}
          </a>
          <span v-else>{{ crumb.label }}</span>
          <span v-if="index < props.breadcrumbs.length - 1" aria-hidden="true">/</span>
        </template>
      </nav>

      <span v-if="props.eyebrow" class="sl-page-header__eyebrow">
        {{ props.eyebrow }}
      </span>

      <h1 class="sl-page-header__title">{{ props.title }}</h1>

      <p v-if="props.subtitle" class="sl-page-header__subtitle">
        {{ props.subtitle }}
      </p>

      <div v-if="$slots.meta" class="sl-page-header__meta">
        <slot name="meta" />
      </div>
    </div>

    <div v-if="$slots.actions" class="sl-page-header__actions">
      <slot name="actions" />
    </div>
  </header>
</template>
