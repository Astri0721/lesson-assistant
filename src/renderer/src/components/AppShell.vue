<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type Component } from 'vue'
import { useMessage } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'
import { useTheme } from '@/composables/useTheme'
import { engineStateDescription, engineStateInfo } from '@/utils/status'
import AppIcon from './AppIcon.vue'
import OverviewView from '@/views/OverviewView.vue'
import PollView from '@/views/PollView.vue'
import SummaryView from '@/views/SummaryView.vue'
import NotesView from '@/views/NotesView.vue'
import ImportView from '@/views/ImportView.vue'
import SettingsView from '@/views/SettingsView.vue'
import LogsView from '@/views/LogsView.vue'
import StudyView from '@/views/StudyView.vue'

const store = useAppStore()
const message = useMessage()
const { isDark, toggleTheme } = useTheme()
const engineStarting = ref(false)

const views: Record<string, Component> = {
  overview: OverviewView,
  poll: PollView,
  summary: SummaryView,
  notes: NotesView,
  import: ImportView,
  settings: SettingsView,
  logs: LogsView,
  study: StudyView,
}

const navGroups = [
  {
    label: '今天',
    items: [
      { key: 'overview', label: '首页', icon: 'home' },
      { key: 'poll', label: '实时轮询', icon: 'radio' },
      { key: 'summary', label: '实时总结', icon: 'sparkles' },
    ],
  },
  {
    label: '资料',
    items: [
      { key: 'notes', label: '笔记管理', icon: 'note' },
      { key: 'import', label: '批量导入', icon: 'import' },
      { key: 'study', label: '复习资料', icon: 'study' },
    ],
  },
  {
    label: '系统',
    items: [
      { key: 'settings', label: '设置', icon: 'settings' },
      { key: 'logs', label: '日志', icon: 'terminal' },
    ],
  },
]

const allTabs = navGroups.flatMap((group) => group.items)

const pageMeta: Record<string, { title: string; description: string }> = {
  overview: { title: '首页', description: '今天屏幕里在学什么，一眼看完。' },
  poll: { title: '实时轮询', description: '看看助手是怎么识别当前窗口和课程画面的。' },
  summary: { title: '实时总结', description: '一节课从被捕捉，到变成笔记的全过程。' },
  notes: { title: '笔记管理', description: '查找、打磨和投递你的学习笔记。' },
  import: { title: '批量导入', description: '把一个合集补成一套完整的课程笔记。' },
  settings: { title: '设置', description: '环境、路径和引擎行为。' },
  logs: { title: '日志', description: '后台刚刚做了什么，都在这里。' },
  study: { title: '复习资料', description: '把老师给的讲义、PPT、PDF 和图片，整理成带重点的复习笔记。' },
}

const activeMeta = computed(() => pageMeta[store.activeTab] ?? { title: '课程助手', description: '' })
const currentView = computed(() => views[store.activeTab] ?? OverviewView)
const stateInfo = computed(() => engineStateInfo(store.state))
const stateTitle = computed(() => engineStateDescription(store.state))
const enabled = computed(() => store.control?.enabled ?? true)

const appliedHint = computed(() => {
  const engine = store.snapshot?.engine.raw
  const applied = engine && typeof engine === 'object' ? (engine as { applied?: { enabled?: boolean } }).applied : undefined
  if (!applied || applied.enabled === undefined) return ''
  return '引擎已生效：' + (applied.enabled ? '开' : '关')
})

let stopNavigate: (() => void) | null = null

onMounted(async () => {
  await store.refresh()
  store.connect()
  stopNavigate = api.subscribeNavigate((target) => {
    if (target.studyId) {
      store.openStudy(target.studyId)
    } else if (target.noteId) {
      store.noteSearch = ''
      store.noteSubjectFilter = ''
      store.activeTab = 'notes'
      void store.selectNote(target.noteId)
    } else if (target.tab && allTabs.some((tab) => tab.key === target.tab)) {
      store.activeTab = target.tab
    }
  })
})

onBeforeUnmount(() => {
  store.disconnect()
  stopNavigate?.()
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
    const result = await api.startEngine()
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
    const result = await api.openDshGui()
    if (!result.ok) message.error(result.message ?? '无法打开 DSH 界面')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand">
        <img src="/favicon.ico" alt="" class="brand-logo" />
        <div>
          <div class="brand-name">课程助手</div>
          <div class="brand-tag">把看过的课，变成自己的笔记</div>
        </div>
      </div>

      <nav class="nav" aria-label="主导航">
        <div v-for="group in navGroups" :key="group.label" class="nav-group">
          <div class="nav-label">{{ group.label }}</div>
          <button
            v-for="item in group.items"
            :key="item.key"
            class="nav-item"
            :class="{ active: store.activeTab === item.key }"
            :aria-current="store.activeTab === item.key ? 'page' : undefined"
            @click="store.activeTab = item.key"
          >
            <AppIcon :name="item.icon" :size="17" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </nav>

      <div class="sidebar-foot">
        <button class="theme-toggle" :aria-label="isDark ? '切换到亮色主题' : '切换到暗色主题'" @click="toggleTheme">
          <AppIcon :name="isDark ? 'sun' : 'moon'" :size="16" />
          <span>{{ isDark ? '亮色模式' : '暗色模式' }}</span>
        </button>
        <div class="brand-foot">B站课程实时总结 · 学科知识地图</div>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <div class="topbar-title">
          <h1>{{ activeMeta.title }}</h1>
          <p>{{ activeMeta.description }}</p>
        </div>
        <div class="topbar-actions">
          <span class="engine-pill" :class="`tone-${stateInfo.tone}`" :title="stateTitle">
            <span class="engine-dot"></span>{{ stateInfo.label }}
          </span>
          <span v-if="appliedHint" class="applied-hint">{{ appliedHint }}</span>
          <n-button v-if="store.snapshot?.dsh?.cli" size="small" quaternary @click="openDsh">
            <template #icon><AppIcon name="external" :size="15" /></template>
            打开 DSH
          </n-button>
          <n-button v-if="store.state === 'offline'" size="small" type="primary" :loading="engineStarting" @click="startEngine">
            启动引擎
          </n-button>
          <div class="gen-control" :title="stateTitle">
            <span>生成</span>
            <n-switch :value="enabled" size="small" @update:value="toggleEnabled" />
            <span class="gen-state">{{ enabled ? '开' : '关' }}</span>
          </div>
        </div>
      </header>

      <main class="content">
        <div class="content-inner">
          <component :is="currentView" />
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg);
  color: var(--ink);
}

.sidebar {
  position: relative;
  width: 228px;
  flex: 0 0 228px;
  display: flex;
  flex-direction: column;
  padding: 22px 14px 16px;
  color: var(--sidebar-ink);
  background: linear-gradient(180deg, var(--sidebar) 0%, var(--sidebar-2) 100%);
  overflow: hidden;
}

.sidebar::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.07) 1px, transparent 1px);
  background-size: 18px 18px;
  pointer-events: none;
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.7), transparent 58%);
}

.brand {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 2px 8px 24px;
}

.brand-logo {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: block;
  flex: 0 0 auto;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28);
}

.brand-name {
  font: 700 17px/1.2 var(--font-display);
  letter-spacing: 0.03em;
  color: #ffffff;
}

.brand-tag {
  margin-top: 3px;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--sidebar-muted);
}

.nav {
  position: relative;
  z-index: 1;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 22px;
  overflow-y: auto;
  padding-bottom: 12px;
}

.nav-label {
  padding: 0 10px;
  margin-bottom: 6px;
  font-size: 10.5px;
  color: var(--sidebar-muted);
  opacity: 0.75;
}

.nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 11px;
  margin-bottom: 2px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: rgba(234, 245, 238, 0.74);
  font-size: 13px;
  text-align: left;
  transition: background 160ms ease, color 160ms ease;
}

.nav-item:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.06);
}

.nav-item.active {
  color: var(--brand-strong);
  background: #f4f7f2;
  font-weight: 600;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.2);
}

.sidebar-foot {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-top: 13px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.theme-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(234, 245, 238, 0.78);
  font-size: 12px;
  text-align: left;
  transition: background 160ms ease, color 160ms ease;
}

.theme-toggle:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.11);
}

.brand-foot {
  padding: 0 4px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--sidebar-muted);
  opacity: 0.8;
}

.workspace {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-shrink: 0;
  padding: 15px 30px;
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  backdrop-filter: blur(10px);
  z-index: 5;
}

.topbar-title h1 {
  margin: 0;
  font: 600 21px/1.25 var(--font-display);
  letter-spacing: -0.01em;
  color: var(--ink);
}

.topbar-title p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.topbar-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}

.engine-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.engine-pill.tone-ok {
  color: var(--ok);
  background: var(--ok-soft);
}

.engine-pill.tone-warn {
  color: var(--warn);
  background: var(--warn-soft);
}

.engine-pill.tone-err {
  color: var(--err);
  background: var(--err-soft);
}

.engine-pill.tone-info {
  color: var(--info);
  background: var(--info-soft);
}

.engine-pill.tone-muted {
  color: var(--muted);
  background: var(--muted-soft);
}

.engine-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  flex: 0 0 auto;
}

.engine-pill.tone-ok .engine-dot {
  animation: engine-pulse 2.4s ease-in-out infinite;
}

@keyframes engine-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(23, 132, 90, 0.28);
  }
  50% {
    box-shadow: 0 0 0 4px rgba(23, 132, 90, 0);
  }
}

.applied-hint {
  max-width: 150px;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.gen-control {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 9px 4px 11px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--surface);
  font-size: 12px;
  color: var(--ink-2);
}

.gen-state {
  width: 12px;
  font-size: 11px;
  color: var(--muted);
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 26px 30px 44px;
}

.content-inner {
  margin: 0 auto;
  max-width: 1260px;
}

.content-inner > * {
  min-width: 0;
}

@media (max-width: 1140px) {
  .topbar {
    padding: 14px 20px;
  }
  .content {
    padding: 20px 20px 36px;
  }
  .applied-hint {
    display: none;
  }
}

@media (max-width: 920px) {
  .sidebar {
    width: 64px;
    flex-basis: 64px;
    padding: 18px 10px;
  }
  .brand {
    padding: 2px 4px 18px;
  }
  .brand > div,
  .nav-label,
  .nav-item span,
  .theme-toggle span,
  .brand-foot {
    display: none;
  }
  .nav-item {
    justify-content: center;
    padding: 10px;
  }
  .theme-toggle {
    justify-content: center;
  }
  .topbar {
    flex-wrap: wrap;
  }
}
</style>
