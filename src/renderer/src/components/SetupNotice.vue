<script setup lang="ts">
import { computed } from 'vue'
import { useMessage } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import { setupDiagnostic } from '@shared/setup-diagnostic'
import AppIcon from './AppIcon.vue'

const store = useAppStore()
const message = useMessage()
const setup = computed(() => store.snapshot?.setup)
const env = computed(() => store.snapshot?.dsh)

async function copyDiagnostic() {
  if (!env.value) return
  try {
    await navigator.clipboard.writeText(setupDiagnostic(env.value))
    message.success('已复制诊断，不含本地路径和原始日志')
  } catch {
    message.error('无法访问剪贴板')
  }
}
</script>

<template>
  <div v-if="setup && setup.phase !== 'idle'" class="setup-status">
    <div class="notice" role="status" :class="setup.phase === 'failed' ? 'error' : setup.phase === 'done' ? 'success' : 'info'">
      <AppIcon :name="setup.phase === 'failed' ? 'alert' : setup.phase === 'done' ? 'check' : 'clock'" :size="15" />
      <span>{{ setup.message }}</span>
      <n-button v-if="env && setup.phase === 'failed'" size="tiny" @click="copyDiagnostic">
        <template #icon><AppIcon name="copy" :size="14" /></template>
        复制诊断
      </n-button>
    </div>
    <details v-if="setup.logs.length">
      <summary>查看详情（含本机路径）</summary>
      <pre class="code-block">{{ setup.logs.join('\n') }}</pre>
    </details>
  </div>
</template>

<style scoped>
.setup-status { min-width: 0; margin-block: 10px; }
.notice { flex-wrap: wrap; }
.notice span { flex: 1 1 220px; overflow-wrap: anywhere; }
summary { cursor: pointer; color: var(--muted); padding-block: 6px; font-size: 12px; }
pre { max-height: 180px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
