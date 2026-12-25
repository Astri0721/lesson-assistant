<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, type Component } from 'vue'
import { NModal, useMessage } from 'naive-ui'
import * as api from '@/api'
import { useDshActions } from '@/composables/useDshActions'
import { useAppStore } from '@/stores/app'
import { useTheme } from '@/composables/useTheme'
import { engineStateDescription, engineStateInfo } from '@/utils/status'
import { allTabs, navGroups, pageMeta } from '@/navigation'
import AppIcon from './AppIcon.vue'
import CommandPalette from './CommandPalette.vue'

// 页面按需加载：首屏只加载 AppShell，其余视图各自拆包。
const views: Record<string, Component> = {
  overview: defineAsyncComponent(() => import('@/views/OverviewView.vue')),
  poll: defineAsyncComponent(() => import('@/views/PollView.vue')),
  summary: defineAsyncComponent(() => import('@/views/SummaryView.vue')),
  notes: defineAsyncComponent(() => import('@/views/NotesView.vue')),
  import: defineAsyncComponent(() => import('@/views/ImportView.vue')),
  study: defineAsyncComponent(() => import('@/views/StudyView.vue')),
  settings: defineAsyncComponent(() => import('@/views/SettingsView.vue')),
  logs: defineAsyncComponent(() => import('@/views/LogsView.vue')),
}

const store = useAppStore()
const message = useMessage()
const { appearance, isDark } = useTheme()
const { openDsh, startEngine, pending: engineStarting, label, status, failure, retry, settings: locateDsh } = useDshActions()
const commandOpen = ref(false)
const alertMode = ref(false)
const bootVisible = ref(false)
const bootLines = ref<string[]>([])
const platform = document.documentElement.dataset.platform ?? 'win'
const shortcutLabel = platform === 'mac' ? '⌘ K' : 'Ctrl K'

const activeMeta = computed(() => pageMeta[store.activeTab] ?? { title: '课程助手', description: '', code: 'OPS/00' })
const currentView = computed(() => views[store.activeTab] ?? views.overview)
const stateInfo = computed(() => engineStateInfo(store.state))
const stateTitle = computed(() => engineStateDescription(store.state))
const enabled = computed(() => store.control?.enabled ?? true)
const collapsed = computed(() => appearance.value.sidebarCollapsed)

const appliedHint = computed(() => {
  const engine = store.snapshot?.engine.raw
  const applied = engine && typeof engine === 'object' ? (engine as { applied?: { enabled?: boolean } }).applied : undefined
  if (!store.snapshot?.engine.fresh) return '等待引擎确认'
  if (typeof applied?.enabled !== 'boolean') return '等待引擎确认'
  if (applied.enabled !== enabled.value) return '引擎仍为' + (applied.enabled ? '开' : '关') + '，等待同步'
  return '引擎已生效：' + (applied.enabled ? '开' : '关')
})

const bootSequence = [
  'LESSON-ASSISTANT // TACTICAL CONSOLE',
  'LINK      renderer online',
  'SNAPSHOT  core state loaded',
  'MODULES   8 / 8 resolved',
  'ENGINE    bridge standby',
  'READY',
]

let stopNavigate: (() => void) | null = null
let bootTimers: number[] = []
let logoTimer: number | undefined
let logoTaps = 0

function navBadge(key: string): string {
  if (key === 'notes' && store.notes.length > 0) return String(store.notes.length)
  if (key === 'study') {
    const pending = store.studyItems.filter((item) => item.status === 'processing').length
    if (pending > 0) return String(pending)
  }
  return ''
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function dismissBoot() {
  bootVisible.value = false
  for (const timer of bootTimers) window.clearTimeout(timer)
  bootTimers = []
}

function startBoot() {
  bootVisible.value = true
  bootLines.value = []
  try {
    sessionStorage.setItem('boot-seen', '1')
  } catch {
    /* 忽略存储不可用 */
  }
  bootSequence.forEach((line, index) => {
    bootTimers.push(
      window.setTimeout(() => {
        bootLines.value.push(line)
      }, 80 + index * 105),
    )
  })
  bootTimers.push(window.setTimeout(dismissBoot, 1150))
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (bootVisible.value) {
    dismissBoot()
    return
  }
  const modifier = event.ctrlKey || event.metaKey
  const target = event.target as HTMLElement | null
  if (modifier && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    commandOpen.value = !commandOpen.value
    return
  }
  if (event.key === 'Escape' && commandOpen.value) {
    commandOpen.value = false
    return
  }
  if (modifier && event.key.toLowerCase() === 'b') {
    if (target?.closest('input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
    void toggleSidebar()
    return
  }
  if (!modifier && !event.altKey && event.key.toLowerCase() === 't') {
    if (commandOpen.value) return
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    event.preventDefault()
    void switchTheme()
  }
}

async function toggleSidebar() {
  try {
    await store.saveAppearance({ sidebarCollapsed: !appearance.value.sidebarCollapsed })
  } catch (error) {
    message.error(errorText(error))
  }
}

async function switchTheme() {
  try {
    await store.saveAppearance({ theme: isDark.value ? 'light' : 'dark' })
  } catch (error) {
    message.error(errorText(error))
  }
}

function onLogoClick() {
  logoTaps += 1
  if (logoTimer) window.clearTimeout(logoTimer)
  if (logoTaps >= 10) {
    logoTaps = 0
    alertMode.value = !alertMode.value
    if (alertMode.value) document.documentElement.dataset.alert = 'on'
    else delete document.documentElement.dataset.alert
    message.info(alertMode.value ? '警戒配色已启用 // 注意休息，别熬太晚。' : '警戒配色已解除。')
    return
  }
  logoTimer = window.setTimeout(() => {
    logoTaps = 0
  }, 1500)
}

async function toggleEnabled(value: boolean) {
  try {
    await store.setControl({ enabled: value })
    message.success('已保存设置，等待引擎确认')
  } catch (error) {
    message.error(errorText(error))
  }
}


onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeydown)
  await Promise.all([store.refresh(), store.loadSettings()])
  store.connect()
  stopNavigate = api.subscribeNavigate((target) => {
    if (target.studyId) {
      store.openStudy(target.studyId)
    } else if (target.noteId) {
      void store.selectNote(target.noteId).catch(e => message.error(errorText(e)))
    } else if (target.tab && allTabs.some((tab) => tab.key === target.tab)) {
      store.activeTab = target.tab
    }
  })
  let seen = false
  try {
    seen = sessionStorage.getItem('boot-seen') === '1'
  } catch {
    seen = false
  }
  if (appearance.value.terminalEffects && !seen) startBoot()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  dismissBoot()
  if (logoTimer) window.clearTimeout(logoTimer)
  delete document.documentElement.dataset.alert
  store.disconnect()
  stopNavigate?.()
})
async function finishDraft(choice: 'save' | 'discard') {
  try {
    await store.selectNote(store.draftTarget, choice)
  } catch (error) {
    store.activeTab = 'notes'
    message.error(errorText(error))
  }
}
</script>

<template>
  <div class="app-shell" :class="[`platform-${platform}`, { 'alert-mode': alertMode }]">
    <aside class="sidebar" :class="{ collapsed }">
      <div class="brand" :title="activeMeta.description">
        <button class="logo-hit" type="button" aria-label="课程助手" @click="onLogoClick">
          <img src="/favicon.ico" alt="" class="brand-logo" draggable="false" />
        </button>
        <div class="brand-copy">
          <span class="brand-name">课程助手</span>
          <span class="brand-sub">LESSON // LOCAL</span>
        </div>
      </div>

      <nav class="nav" aria-label="主导航">
        <section v-for="(group, groupIndex) in navGroups" :key="group.label" class="nav-group">
          <div class="nav-label">
            <span>{{ group.label }}</span>
            <span class="nav-index">0{{ groupIndex + 1 }}</span>
          </div>
          <button
            v-for="item in group.items"
            :key="item.key"
            type="button"
            class="nav-item"
            :class="{ active: store.activeTab === item.key }"
            :aria-current="store.activeTab === item.key ? 'page' : undefined"
            :title="item.label"
            @click="store.activeTab = item.key"
          >
            <AppIcon :name="item.icon" :size="16" />
            <span class="nav-text">{{ item.label }}</span>
            <span v-if="navBadge(item.key)" class="nav-count">{{ navBadge(item.key) }}</span>
          </button>
        </section>
      </nav>

      <div class="sidebar-meta" aria-hidden="true">
        <span>LOCAL</span><span>LINK</span><span>MEM</span>
      </div>

      <div class="sidebar-foot">
        <button class="side-action" type="button" @click="switchTheme">
          <AppIcon :name="isDark ? 'sun' : 'moon'" :size="15" />
          <span>{{ isDark ? '浅色主题' : '深色主题' }}</span>
          <kbd>T</kbd>
        </button>
        <button class="side-action" type="button" @click="commandOpen = true">
          <AppIcon name="terminal" :size="15" />
          <span>指令面板</span>
          <kbd>{{ platform === 'mac' ? '⌘K' : '^K' }}</kbd>
        </button>
        <div class="brand-foot">数据只在本机 · 把看过的课变成自己的笔记</div>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <div class="topbar-left">
          <button
            class="chrome-btn"
            type="button"
            :aria-label="collapsed ? '展开侧边栏' : '折叠侧边栏'"
            :title="(collapsed ? '展开' : '折叠') + '侧边栏 (Ctrl+B)'"
            @click="toggleSidebar"
          >
            <AppIcon name="panelLeft" :size="15" />
          </button>
          <div class="crumb" :title="activeMeta.title + ' · ' + activeMeta.description">
            <span class="crumb-code">{{ activeMeta.code }}</span>
            <span class="crumb-slash">/</span>
            <h1>{{ activeMeta.title }}</h1>
            <span v-if="alertMode" class="alert-tag">ALERT</span>
          </div>
        </div>

        <button class="command-trigger" type="button" aria-label="打开命令面板" @click="commandOpen = true">
          <AppIcon name="search" :size="14" />
          <span class="command-placeholder">搜索页面与指令…</span>
          <kbd>{{ shortcutLabel }}</kbd>
        </button>

        <div class="topbar-right">
          <span class="engine-pill" :class="`tone-${stateInfo.tone}`" :title="stateTitle">
            <span class="engine-dot"></span>
            <span class="engine-text">{{ stateInfo.label }}</span>
          </span>
          <span v-if="appliedHint" class="applied-hint">{{ appliedHint }}</span>
          <button
            :disabled="engineStarting"
            class="chrome-btn"
            type="button"
            :title="label"
            :aria-label="label"
            @click="openDsh"
          >
            <AppIcon name="external" :size="15" />
          </button>
          <n-button v-if="store.state === 'offline'" size="tiny" type="primary" :loading="engineStarting" @click="startEngine">
            {{ engineStarting ? '检测中' : '启动引擎' }}
          </n-button>
          <div class="gen-control" :title="stateTitle">
            <span class="gen-label">自动检测并记笔记</span>
            <n-switch aria-label="自动检测并记笔记" :value="enabled" size="small" @update:value="toggleEnabled" />
            <span class="gen-state">{{ enabled ? '开' : '关' }}</span>
          </div>
        </div>
      </header>

      <div v-if="failure" class="dsh-error" role="alert">
        <details><summary>DSH 连接失败 · 查看详情</summary>{{ failure }} · {{ status }}</details>
        <n-button size="tiny" @click="retry">重试</n-button>
        <n-button size="tiny" @click="locateDsh">设置</n-button>
        <button class="chrome-btn" aria-label="关闭提示" @click="failure = ''">×</button>
      </div>
      <main class="content">
        <div class="content-inner">
          <Suspense>
            <component :is="currentView" />
            <template #fallback>
              <div class="view-loading" role="status">
                <span class="loading-mark"></span>
                正在加载模块…
              </div>
            </template>
          </Suspense>
        </div>
      </main>
    </div>

    <Transition name="boot">
      <div v-if="bootVisible" class="boot-overlay" role="status" aria-label="启动自检" @click="dismissBoot">
        <div class="boot-panel">
          <div class="boot-head">
            <span>SYSTEM BOOT // SELF CHECK</span>
            <span v-if="store.snapshot?.dsh?.build">v{{ store.snapshot.dsh.build.version }}</span>
          </div>
          <div class="boot-log">
            <p v-for="(line, index) in bootLines" :key="index">
              <span class="boot-mark">&gt;</span>{{ line }}
            </p>
            <p v-if="bootLines.length < bootSequence.length" class="boot-cursor"><span class="boot-mark">&gt;</span><span class="fx-blink">_</span></p>
          </div>
          <div class="boot-foot">点击或按任意键跳过</div>
        </div>
      </div>
    </Transition>

    <CommandPalette v-model:open="commandOpen" />
  </div>
  <NModal preset="dialog" title="笔记修改尚未保存" :show="!!store.draftTarget"
    @update:show="show => { if (!show) store.draftTarget = '' }">
    <template #action>
      <n-button @click="store.draftTarget = ''; store.activeTab = 'notes'">继续编辑</n-button>
      <n-button @click="finishDraft('discard')">放弃修改</n-button>
      <n-button type="primary" @click="finishDraft('save')">保存并切换</n-button>
    </template>
  </NModal>
</template>

<style scoped>
.app-shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--font-ui);
}

.sidebar {
  position: relative;
  width: var(--sidebar-w);
  flex: 0 0 var(--sidebar-w);
  display: flex;
  flex-direction: column;
  color: var(--sidebar-ink);
  background: var(--sidebar);
  border-right: 1px solid var(--chrome-line);
  transition: width 180ms ease, flex-basis 180ms ease;
  overflow: hidden;
  z-index: 2;
}

.sidebar::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(var(--grid-line) 1px, transparent 1px),
    linear-gradient(90deg, var(--grid-line) 1px, transparent 1px);
  background-size: 24px 24px;
  pointer-events: none;
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.8), transparent 68%);
}

.sidebar::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  width: 1px;
  height: 100%;
  background: linear-gradient(180deg, var(--brand) 0%, transparent 24%, transparent 80%, var(--chrome-line) 100%);
  opacity: 0.65;
  pointer-events: none;
}

.brand {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 9px;
  height: var(--topbar-h);
  flex: 0 0 var(--topbar-h);
  padding: 0 12px;
  border-bottom: 1px solid var(--chrome-line);
  -webkit-app-region: drag;
  user-select: none;
}

.logo-hit {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  background: transparent;
  -webkit-app-region: no-drag;
}

.brand-logo {
  width: 24px;
  height: 24px;
  display: block;
  border-radius: 3px;
  object-fit: contain;
}

.brand-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.1;
  white-space: nowrap;
}

.brand-name {
  font: 600 13px/1.2 var(--font-display);
  letter-spacing: 0.04em;
  color: #f2f7f3;
}

.brand-sub {
  margin-top: 2px;
  font: 500 7.5px/1.2 var(--font-mono);
  letter-spacing: 0.12em;
  color: var(--sidebar-muted);
  opacity: 0.8;
}

.nav {
  position: relative;
  z-index: 1;
  flex: 1;
  padding: 12px 8px 10px;
  overflow-y: auto;
  overflow-x: hidden;
}

.nav-group + .nav-group {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--chrome-line);
}

.nav-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 5px;
  font: 600 9px/1.4 var(--font-mono);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--sidebar-muted);
  white-space: nowrap;
}

.nav-index {
  font-size: 8px;
  opacity: 0.55;
}

.nav-item {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  height: 33px;
  padding: 0 9px;
  margin-bottom: 2px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: color-mix(in srgb, var(--sidebar-ink) 72%, transparent);
  font-size: 12.5px;
  text-align: left;
  white-space: nowrap;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}

.nav-item:hover {
  color: var(--sidebar-ink);
  background: rgba(255, 255, 255, 0.05);
}

.nav-item.active {
  color: var(--brand);
  background: color-mix(in srgb, var(--brand) 11%, transparent);
  border-color: color-mix(in srgb, var(--brand) 24%, transparent);
  font-weight: 600;
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 3px;
  bottom: 3px;
  width: 2px;
  background: var(--brand);
}

.nav-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-count {
  flex: 0 0 auto;
  min-width: 17px;
  height: 16px;
  padding: 0 4px;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--brand) 30%, transparent);
  background: var(--brand-soft);
  color: var(--brand);
  font: 600 9px/1 var(--font-mono);
}

.sidebar-meta {
  position: relative;
  z-index: 1;
  display: flex;
  justify-content: space-between;
  padding: 0 14px 8px;
  font: 500 7.5px/1 var(--font-mono);
  letter-spacing: 0.1em;
  color: var(--sidebar-muted);
  opacity: 0.55;
  white-space: nowrap;
}

.sidebar-foot {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 8px 12px;
  border-top: 1px solid var(--chrome-line);
}

.side-action {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 29px;
  padding: 0 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--sidebar-muted);
  font-size: 11.5px;
  text-align: left;
  white-space: nowrap;
}

.side-action:hover {
  color: var(--sidebar-ink);
  border-color: var(--chrome-line);
  background: rgba(255, 255, 255, 0.04);
}

.side-action span {
  flex: 1;
}

.side-action kbd {
  font: 500 8.5px/1 var(--font-mono);
  color: var(--sidebar-muted);
  opacity: 0.6;
}

.brand-foot {
  padding: 5px 8px 0;
  font-size: 9.5px;
  line-height: 1.45;
  color: var(--sidebar-muted);
  opacity: 0.65;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
  gap: 12px;
  height: var(--topbar-h);
  flex: 0 0 var(--topbar-h);
  padding: 0 12px;
  border-bottom: 1px solid var(--chrome-line);
  background: var(--chrome);
  color: var(--chrome-ink);
  -webkit-app-region: drag;
  user-select: none;
  position: relative;
  z-index: 5;
}

.platform-win .topbar {
  padding-right: 148px;
}

.topbar button,
.topbar .gen-control,
.topbar .engine-pill,
.topbar .applied-hint {
  -webkit-app-region: no-drag;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 0 0 auto;
}

.chrome-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 27px;
  height: 27px;
  flex: 0 0 auto;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--chrome-muted);
}

.chrome-btn:hover {
  color: var(--chrome-ink);
  border-color: var(--chrome-line);
  background: rgba(255, 255, 255, 0.05);
}

.crumb {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
  white-space: nowrap;
}

.crumb-code {
  font: 600 9.5px/1 var(--font-mono);
  letter-spacing: 0.08em;
  color: var(--brand);
}

.crumb-slash {
  font: 500 10px/1 var(--font-mono);
  color: var(--chrome-muted);
  opacity: 0.7;
}

.crumb h1 {
  margin: 0;
  font: 600 14px/1 var(--font-display);
  letter-spacing: 0.02em;
  color: var(--chrome-ink);
  overflow: hidden;
  text-overflow: ellipsis;
}

.alert-tag {
  margin-left: 2px;
  padding: 1px 4px;
  border: 1px solid var(--err);
  color: var(--err);
  font: 700 8px/1 var(--font-mono);
  letter-spacing: 0.08em;
}

.command-trigger {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 0 1 250px;
  min-width: 38px;
  height: 27px;
  margin: 0 auto;
  padding: 0 8px;
  border: 1px solid var(--chrome-line);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.025);
  color: var(--chrome-muted);
  font-size: 11.5px;
  text-align: left;
}

.command-trigger:hover {
  border-color: color-mix(in srgb, var(--brand) 40%, transparent);
  color: var(--chrome-ink);
  background: rgba(255, 255, 255, 0.05);
}

.command-placeholder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.command-trigger kbd {
  flex: 0 0 auto;
  padding: 1px 4px;
  border: 1px solid var(--chrome-line);
  font: 500 8.5px/1.4 var(--font-mono);
  color: var(--chrome-muted);
}

.topbar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex: 0 0 auto;
  min-width: 0;
}

.engine-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  font-weight: 600;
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
  color: var(--chrome-muted);
  background: rgba(255, 255, 255, 0.04);
}

.engine-dot {
  width: 5px;
  height: 5px;
  background: currentColor;
  flex: 0 0 auto;
}

.engine-pill.tone-ok .engine-dot {
  animation: engine-pulse 2.4s ease-in-out infinite;
}

@keyframes engine-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--brand) 35%, transparent);
  }
  50% {
    box-shadow: 0 0 0 3px transparent;
  }
}

.applied-hint {
  max-width: 105px;
  font-size: 10px;
  color: var(--chrome-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.gen-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 27px;
  padding: 0 7px;
  border: 1px solid var(--chrome-line);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.025);
  font-size: 10.5px;
  color: var(--chrome-muted);
  white-space: nowrap;
  --n-height: 18px;
}

.gen-state {
  width: 10px;
  color: var(--brand);
  font-weight: 600;
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: var(--content-pad-y) var(--content-pad-x) 34px;
  background-image:
    linear-gradient(var(--grid-line) 1px, transparent 1px),
    linear-gradient(90deg, var(--grid-line) 1px, transparent 1px);
  background-size: 32px 32px;
  background-attachment: local;
}

.content-inner {
  margin: 0 auto;
  max-width: 1240px;
}

.content-inner > * {
  min-width: 0;
}

.view-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  min-height: 220px;
  color: var(--muted);
  font: 500 11.5px/1 var(--font-mono);
  letter-spacing: 0.04em;
}

.loading-mark {
  width: 7px;
  height: 7px;
  background: var(--brand);
  animation: fx-blink 0.9s steps(2, jump-none) infinite;
}

.boot-overlay {
  position: fixed;
  inset: 0;
  z-index: 5000;
  display: grid;
  place-items: center;
  background: #040807;
  color: #cfe5d8;
  font-family: var(--font-mono);
}

.boot-overlay::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.025) 0 1px, transparent 1px 3px);
}

.boot-panel {
  width: min(440px, calc(100vw - 48px));
  border: 1px solid var(--chrome-line);
  background: #060c0b;
  padding: 14px 16px;
  box-shadow: 0 0 0 1px #000, 0 18px 50px rgba(0, 0, 0, 0.6);
  position: relative;
  z-index: 1;
}

.boot-head {
  display: flex;
  justify-content: space-between;
  padding-bottom: 9px;
  border-bottom: 1px solid var(--chrome-line);
  font-size: 9px;
  letter-spacing: 0.12em;
  color: var(--brand);
}

.boot-log {
  min-height: 130px;
  padding: 10px 0 8px;
  font-size: 11px;
  line-height: 1.7;
  color: #b8d2c3;
}

.boot-log p {
  margin: 0;
  white-space: pre;
}

.boot-mark {
  margin-right: 7px;
  color: var(--brand);
}

.boot-cursor {
  color: var(--brand);
}

.boot-foot {
  padding-top: 8px;
  border-top: 1px solid var(--chrome-line);
  font-size: 9px;
  color: #647a6e;
  text-align: right;
}

.boot-enter-active,
.boot-leave-active {
  transition: opacity 220ms ease;
}

.boot-enter-from,
.boot-leave-to {
  opacity: 0;
}

.dsh-error {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 12px;
  color: var(--err);
  overflow-wrap: anywhere;
}
.dsh-error details { flex: 1; min-width: 0; }
.dsh-error summary { cursor: pointer; }

@media (max-width: 1260px) {
  .applied-hint {
    display: none;
  }

  .command-trigger {
    flex-basis: 190px;
  }
}

@media (max-width: 920px) {
  .sidebar {
    width: 60px;
    flex-basis: 60px;
  }

  .brand {
    justify-content: center;
    padding: 0 6px;
  }

  .brand-copy,
  .nav-label,
  .nav-text,
  .nav-count,
  .sidebar-meta,
  .side-action span,
  .side-action kbd,
  .brand-foot {
    display: none;
  }

  .nav {
    padding: 10px 6px;
  }

  .nav-group + .nav-group {
    margin-top: 9px;
    padding-top: 9px;
  }

  .nav-item {
    justify-content: center;
    padding: 0;
  }

  .side-action {
    justify-content: center;
    padding: 0;
  }
}

@media (max-width: 1150px) {
  .platform-win .topbar {
    padding-right: 144px;
  }

  .crumb-code,
  .crumb-slash {
    display: none;
  }

  .command-trigger {
    flex: 0 0 34px;
    justify-content: center;
    padding: 0;
  }

  .command-placeholder,
  .command-trigger kbd {
    display: none;
  }

  .engine-text,
  .gen-label {
    display: none;
  }

  .engine-pill {
    padding: 4px 5px;
  }
}

@media (max-height: 580px) {
  .sidebar-meta {
    display: none;
  }

  .nav {
    padding: 8px 8px 6px;
  }

  .nav-group + .nav-group {
    margin-top: 10px;
    padding-top: 8px;
  }

  .nav-item {
    height: 30px;
    margin-bottom: 1px;
  }

  .sidebar-foot {
    gap: 2px;
    padding: 8px 8px;
  }

  .side-action {
    height: 26px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sidebar,
  .boot-enter-active,
  .boot-leave-active {
    transition: none;
  }
}
</style>
