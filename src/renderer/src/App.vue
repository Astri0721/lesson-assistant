<script setup lang="ts">
import { computed } from 'vue'
import { darkTheme } from 'naive-ui'
import AppShell from './components/AppShell.vue'
import { useTheme } from './composables/useTheme'
import { buildThemeOverrides } from './theme'

const { appearance } = useTheme()
const isDark = computed(() => appearance.value.theme === 'dark')
const overrides = computed(() => buildThemeOverrides(isDark.value))
</script>

<template>
  <n-config-provider :theme="isDark ? darkTheme : null" :theme-overrides="overrides">
    <n-message-provider>
      <n-dialog-provider>
        <AppShell />
      </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>
