<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { createDiscreteApi } from 'naive-ui'
import { useAppStore } from './stores/app'
import { openDshGui as apiOpenDshGui, startEngine as apiStartEngine } from './api'
import OverviewView from './views/OverviewView.vue'
import PollView from './views/PollView.vue'
import SummaryView from './views/SummaryView.vue'
import NotesView from './views/NotesView.vue'
import ImportView from './views/ImportView.vue'
import SettingsView from './views/SettingsView.vue'

const store = useAppStore()
const { message } = createDiscreteApi(['message'])
const activeTab = computed({
  get: () => store.activeTab,
  set: (value: string) => (store.activeTab = value),
})
const engineStarting = ref(false)

onMounted(() => {
  void store.refresh()
  store.connect()
})
onBeforeUnmount(() => store.disconnect())

const stateText = computed(() => {
  const map: Record<string, string> = {
    running: '运行中 · 检测 → 总结 → 投递新会话',
    paused: '已暂停 · 不检测、不总结、不写笔记',
    online: '引擎已启动，等待桥接心跳…',
    offline: '引擎离线 · 只能看/改笔记',
  }
  return map[store.state] ?? store.state
})

const stateTagType = computed(() => {
  const map: Record<string, 'success' | 'warning' | 'error' | 'info'> = {
    running: 'success',
    paused: 'warning',
    online: 'info',
    offline: 'error',
  }
  return map[store.state] ?? 'info'
})

const appliedHint = computed(() => {
  const engine = store.snapshot?.engine.raw
  const applied = engine && typeof engine === 'object' ? (engine as { applied?: { enabled?: boolean } }).applied : undefined
  if (!applied || applied.enabled === undefined) return ''
  return '引擎生效：' + (applied.enabled ? '开' : '关')
})

async function toggleEnabled(value: boolean) {
  try {
    await store.setControl({ enabled: value })
    message.success(value ? '已开启：恢复检测与知识笔记生成' : '已关闭：不检测、不总结、不写笔记')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function startEngine() {
  engineStarting.value = true
  try {
    const result = await apiStartEngine()
    if (!result.ok) message.error(result.error ?? result.message ?? '启动失败')
    else message.success(result.message ?? '已请求启动引擎')
    setTimeout(() => void store.refresh(), 3000)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    engineStarting.value = false
  }
}

async function openDsh() {
  try {
    const result = await apiOpenDshGui()
    if (!result.ok) message.error(result.message ?? '无法打开 DSH 界面')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <n-config-provider>
    <n-message-provider>
      <n-dialog-provider>
        <n-layout style="height: 100vh">
          <n-layout-header bordered style="padding: 12px 20px">
            <n-space align="center" justify="space-between" :wrap="true">
              <n-space align="center" :size="10">
                <n-space align="center" :size="7">
                  <img src="/favicon.ico" alt="" width="22" height="22" style="display: block" />
                  <n-text strong style="font-size: 17px">课程助手</n-text>
                </n-space>
                <n-text depth="3" style="font-size: 13px">B站课程实时总结 · 学科知识地图 · 笔记投递新会话</n-text>
              </n-space>
              <n-space align="center" :size="12">
                <n-tag :type="stateTagType" round size="medium">{{ stateText }}</n-tag>
                <n-button v-if="store.snapshot?.dsh?.cli" size="small" @click="openDsh">打开 DSH</n-button>
                <n-button
                  v-if="store.state === 'offline'"
                  size="small"
                  type="primary"
                  :loading="engineStarting"
                  @click="startEngine"
                >
                  启动引擎
                </n-button>
                <n-switch
                  :value="store.control?.enabled ?? true"
                  size="large"
                  @update:value="toggleEnabled"
                >
                  <template #checked>生成：开</template>
                  <template #unchecked>生成：关</template>
                </n-switch>
                <n-text v-if="appliedHint" depth="3" style="font-size: 12px">{{ appliedHint }}</n-text>
              </n-space>
            </n-space>
          </n-layout-header>
          <n-layout-content>
            <n-tabs v-model:value="activeTab" type="line" animated style="padding: 0 20px">
              <n-tab-pane name="overview" tab="概览">
                <OverviewView />
              </n-tab-pane>
              <n-tab-pane name="poll" tab="实时轮询">
                <PollView />
              </n-tab-pane>
              <n-tab-pane name="summary" tab="实时总结">
                <SummaryView :on-open-notes="() => (activeTab = 'notes')" />
              </n-tab-pane>
              <n-tab-pane name="notes" tab="笔记管理">
                <NotesView />
              </n-tab-pane>
              <n-tab-pane name="import" tab="批量导入">
                <ImportView />
              </n-tab-pane>
              <n-tab-pane name="settings" tab="设置 / 日志">
                <SettingsView />
              </n-tab-pane>
            </n-tabs>
          </n-layout-content>
        </n-layout>
      </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>
