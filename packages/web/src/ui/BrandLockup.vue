<script setup lang="ts">
import { computed } from "vue";
import logoDark from "../assets/brand/logo-dark.svg";
import logoLight from "../assets/brand/logo-light.svg";
import logoMark from "../assets/brand/logo-mark.svg";
import { useTheme } from "./theme/vue";

withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });

const { isDark } = useTheme();
const logoSrc = computed(() => (isDark.value ? logoDark : logoLight));
</script>

<template>
  <span class="brand-lockup" :class="{ 'brand-lockup--compact': compact }">
    <img
      class="brand-lockup__logo"
      :src="compact ? logoMark : logoSrc"
      alt="CaseLoop"
      draggable="false"
    />
  </span>
</template>

<style scoped>
.brand-lockup {
  display: inline-flex;
  align-items: center;
  color: var(--text);
}

.brand-lockup__logo {
  display: block;
  height: 26px;
  width: auto;
}

.brand-lockup--compact .brand-lockup__logo {
  width: 24px;
  height: 24px;
}

@media (max-width: 639px) {
  .brand-lockup__logo {
    height: 22px;
  }
}
</style>
