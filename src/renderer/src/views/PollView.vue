<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useMessage } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import type { PollEvent } from '@/types'
import { formatClock, formatDateTime } from '@/utils/format'
import { engineStateInfo } from '@/utils/status'
import AppIcon from '@/components/AppIcon.vue'

const store = useAppStore()
const message = useMessage()

const pollSeconds = ref(15)
const stableValue = ref(2)
const bridgeSeconds = ref(8)

let pollTimer: ReturnType<typeof setTimeout> | undefined
let stableTimer: ReturnType<typeof setTimeout> | undefined
let bridgeTimer: ReturnType<typeof setTimeout> | undefined

const control = computed(() => store.control)

watch(
  () => control.value?.pollIntervalMs,
  (value) => {
    if (value) pollSeconds.value = Math.round(value / 1000)
  },
  { immediate: true },
)
watch(
  () => control.value?.stablePolls,
  (value) => {
    if (value) stableValue.value = value
  },
  { immediate: true },
)
watch(
  () => control.value?.bridgePollMs,
  (value) => {
    if (value) bridgeSeconds.value = Math.round(value / 1000)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (pollTimer) clearTimeout(pollTimer)
  if (stableTimer) clearTimeout(stableTimer)
  if (bridgeTimer) clearTimeout(bridgeTimer)
})

async function commit(key: 'pollIntervalMs' | 'stablePolls' | 'bridgePollMs', value: number) {
  try {
    await store.setControl({ [key]: value })
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

function commitPoll(value: number) {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = setTimeout(() => void commit('pollIntervalMs', value * 1000), 500)
}
function commitStable(value: number) {
  if (stableTimer) clearTimeout(stableTimer)
  stableTimer = setTimeout(() => void commit('stablePolls', value), 500)
}
function commitBridge(value: number) {
  if (bridgeTimer) clearTimeout(bridgeTimer)
  bridgeTimer = setTimeout(() => void commit('bridgePollMs', value * 1000), 500)
}

const foreground = computed(() => store.snapshot?.foreground ?? null)
const stateInfo = computed(() => engineStateInfo(store.state))

const engineCourseMap = computed(() => {
  const engine = store.snapshot?.engine.raw
  if (!engine || typeof engine !== 'object') return null
  return (engine as { coursemap?: { enabled?: boolean; pollIntervalMs?: number; stablePolls?: number; entryFound?: boolean } }).coursemap
})

const applyHint = computed(() => {
  const cm = engineCourseMap.value
  if (!cm) return '桥接尚未上报心跳：设置会先写入控制文件，桥接上线后自动生效。'
  if (cm.entryFound === false) return '未找到 coursemap 条目：开关只能写入控制文件，需要重启 DSH。'
  return (
    '引擎已生效：间隔 ' + (cm.pollIntervalMs ?? 0) / 1000 + 's · 稳定 ' + (cm.stablePolls ?? 0) +
    ' 次 · 开关 ' + (cm.enabled ? '开' : '关') + '（热更新，无需重启）'
  )
})

const events = computed<PollEvent[]>(() => store.snapshot?.events ?? [])
const eventFilter = ref<'all' | 'classify' | 'fetch' | 'error'>('all')
const eventSearch = ref('')

const kindLabels: Record<string, string> = {
  fg: '前台窗口',
  browser: '标题变化',
  classify: '课程判断',
  fetch: '抓取内容',
  fetchError: '抓取失败',
  error: '异常',
  note: '笔记生成',
  deliver: '投递',
  skip: '跳过',
}

function kindLabel(kind: string): string {
  return kindLabels[kind] ?? kind
}

function eventTone(kind: string): string {
  if (kind === 'fetch' || kind === 'deliver' || kind === 'note') return 'ok'
  if (kind === 'classify') return 'info'
  if (kind === 'fetchError' || kind === 'error') return 'err'
  if (kind === 'browser') return 'warn'
  return 'muted'
}

function resultText(event: PollEvent): string {
  if (event.kind === 'classify' && event.result && typeof event.result === 'object') {
    const result = event.result as { isCourse?: boolean; subject?: string }
    if (result.isCourse === false) return '判定为非课程'
    return '归入「' + (result.subject ?? '?') + '」'
  }
  if (event.kind === 'fetch') {
    return 'bvid ' + (event.bvid ?? '') + ' · 弹幕 ' + (event.danmaku ?? 0) + ' · 评论 ' + (event.comments ?? 0)
  }
  if (event.kind === 'fetchError' || event.kind === 'error') {
    return String(event.message ?? '错误').slice(0, 80)
  }
  if (event.kind === 'browser') return '检测到新标题'
  return String(event.message ?? '')
}

function matchesFilter(event: PollEvent): boolean {
  if (eventFilter.value === 'all') return true
  if (eventFilter.value === 'error') return event.kind === 'fetchError' || event.kind === 'error'
  return event.kind === eventFilter.value
}

const filteredEvents = computed(() => {
  const query = eventSearch.value.trim().toLowerCase()
  return events.value.filter((event) => {
    if (!matchesFilter(event)) return false
    if (!query) return true
    const haystack = [event.title, event.proc, event.kind, event.message, resultText(event)].join(' ').toLowerCase()
    return haystack.includes(query)
  })
})

const filterOptions = computed(() => [
  { value: 'all' as const, label: '全部', count: events.value.length },
  { value: 'classify' as const, label: '课程判断', count: events.value.filter((e) => e.kind === 'classify').length },
  { value: 'fetch' as const, label: '抓取内容', count: events.value.filter((e) => e.kind === 'fetch').length },
  {
    value: 'error' as const,
    label: '异常',
    count: events.value.filter((e) => e.kind === 'fetchError' || e.kind === 'error').length,
  },
])
</script>

<template>
  <div class="poll-page">
    <section class="poll-grid">
      <article class="panel fg-panel">
        <div class="panel-head compact">
          <div>
            <span class="kicker">现在的前台窗口</span>
            <h3 class="fg-title">{{ foreground?.title || '还没有读到窗口' }}</h3>
          </div>
          <span class="status-badge" :class="`tone-${stateInfo.tone}`">{{ stateInfo.label }}</span>
        </div>
        <div class="fg-meta">
          <span class="meta-item">
            <AppIcon name="terminal" :size="14" />
            {{ foreground?.proc || '未知进程' }}
          </span>
          <span class="meta-item">
            <AppIcon name="clock" :size="14" />
            {{ foreground ? formatDateTime(foreground.at) : '尚未采样' }}
          </span>
        </div>
        <div v-if="control && !control.enabled" class="notice warn">
          <AppIcon name="alert" :size="15" />
          <span>应用已关闭生成：还会继续观察窗口，但不会生成新笔记。</span>
        </div>
        <p class="fg-note">
          助手只会把前台窗口当作线索；B 站、浏览器和视频标题的识别，都在这张卡下面进行。
        </p>
      </article>

      <article class="panel cadence-panel">
        <div class="panel-head compact">
          <div>
            <h3>检测节奏</h3>
            <p>拖动后自动写入控制文件，桥接会热更新。</p>
          </div>
        </div>
        <div class="slider-stack">
          <div class="slider-row">
            <div class="slider-head">
              <span>检测间隔</span>
              <strong>{{ pollSeconds }} 秒</strong>
            </div>
            <n-slider v-model:value="pollSeconds" :min="5" :max="120" :step="1" @update:value="commitPoll" />
          </div>
          <div class="slider-row">
            <div class="slider-head">
              <span>连续稳定</span>
              <strong>{{ stableValue }} 次</strong>
            </div>
            <n-slider v-model:value="stableValue" :min="1" :max="5" :step="1" @update:value="commitStable" />
          </div>
          <div class="slider-row">
            <div class="slider-head">
              <span>桥接扫描</span>
              <strong>{{ bridgeSeconds }} 秒</strong>
            </div>
            <n-slider v-model:value="bridgeSeconds" :min="2" :max="60" :step="1" @update:value="commitBridge" />
          </div>
        </div>
        <p class="cadence-hint">{{ applyHint }}</p>
      </article>
    </section>

    <section class="panel events-panel">
      <div class="panel-head">
        <div>
          <h3>观察与处理流水</h3>
          <p>来自 poll.log，最近 40 条。</p>
        </div>
        <div class="panel-actions">
          <div class="search-field">
            <AppIcon name="search" :size="14" />
            <input v-model="eventSearch" type="search" placeholder="搜索标题、进程或结果" aria-label="搜索观察记录" />
          </div>
        </div>
      </div>

      <div class="events-toolbar">
        <div class="pill-group">
          <button
            v-for="option in filterOptions"
            :key="option.value"
            class="filter-pill"
            :class="{ active: eventFilter === option.value }"
            @click="eventFilter = option.value"
          >
            {{ option.label }}
            <span class="pill-count">{{ option.count }}</span>
          </button>
        </div>
        <span class="events-count">{{ filteredEvents.length }} 条</span>
      </div>

      <div v-if="filteredEvents.length" class="event-list">
        <div v-for="(event, index) in filteredEvents" :key="index" class="event-row">
          <span class="event-time">{{ formatClock(event.at) }}</span>
          <span class="event-dot" :class="`is-${eventTone(event.kind)}`"></span>
          <div class="event-body">
            <div class="event-title">{{ event.title || event.proc || '—' }}</div>
            <div class="event-sub">
              <span class="event-kind">{{ kindLabel(event.kind) }}</span>
              <span v-if="event.proc && event.title">{{ event.proc }}</span>
              <span v-if="resultText(event)" class="event-result">{{ resultText(event) }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="empty-inline compact">
        <p>暂无观察记录。前台不是浏览器时，这里不会留下记录。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.poll-page {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
}

.poll-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(280px, 0.85fr);
  gap: var(--stack-gap);
  align-items: stretch;
}

.fg-panel {
  display: flex;
  flex-direction: column;
  padding: var(--panel-pad);
}

.fg-title {
  margin-top: 7px !important;
  font-size: 18px !important;
  line-height: 1.45 !important;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.fg-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin-top: 8px;
  color: var(--muted);
  font-size: 12px;
}

.meta-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.fg-note {
  margin: auto 0 0;
  padding-top: 14px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted);
}

.fg-panel .notice {
  margin-top: 14px;
}

.cadence-panel {
  padding: var(--panel-pad);
}

.slider-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.slider-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.slider-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 12px;
  color: var(--ink-2);
}

.slider-head strong {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.cadence-hint {
  margin: 14px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted);
}

.events-panel {
  padding: var(--panel-pad);
}

.search-field {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 210px;
  max-width: 100%;
  padding: 5px 8px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--muted);
  transition: border-color 160ms ease;
}

.search-field:focus-within {
  border-color: var(--brand);
}

.search-field input {
  width: 100%;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink);
}

.search-field input::placeholder {
  color: var(--faint);
}

.events-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}

.pill-count {
  margin-left: 3px;
  font-size: 10px;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.events-count {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--muted);
}

.event-list {
  display: flex;
  flex-direction: column;
}

.event-row {
  display: grid;
  grid-template-columns: 56px 8px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  padding: 9px 2px;
  border-bottom: 1px solid var(--line);
  transition: background 140ms ease;
}

.event-row:hover {
  background: var(--surface-2);
}

.event-row:last-child {
  border-bottom: none;
  padding-bottom: 4px;
}

.event-time {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--faint);
  padding-top: 2px;
  font-variant-numeric: tabular-nums;
}

.event-dot {
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: 1px;
  background: var(--faint);
}

.event-dot.is-ok {
  background: var(--ok);
}

.event-dot.is-info {
  background: var(--info);
}

.event-dot.is-err {
  background: var(--err);
}

.event-dot.is-warn {
  background: var(--warn);
}

.event-dot.is-muted {
  background: var(--faint);
}

.event-body {
  min-width: 0;
}

.event-title {
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.event-sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-top: 3px;
  font-size: 11px;
  color: var(--muted);
}

.event-kind {
  color: var(--ink-2);
}

.event-result {
  color: var(--muted);
  overflow-wrap: anywhere;
}

@media (max-width: 900px) {
  .poll-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
