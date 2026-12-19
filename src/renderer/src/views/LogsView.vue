<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useMessage } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import { formatDateTime } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'

const store = useAppStore()
const message = useMessage()

const kinds = [
  { value: 'poll' as const, label: '轮询', file: 'poll.log' },
  { value: 'delivery' as const, label: '投递', file: 'delivery.log' },
  { value: 'engine' as const, label: '引擎', file: 'engine.json' },
  { value: 'app' as const, label: '应用', file: 'app.log' },
]

const search = ref('')
const autoRefresh = ref(true)
const autoScroll = ref(true)
const refreshing = ref(false)
const lastUpdated = ref(0)
const logBox = ref<HTMLElement | null>(null)
let timer: number | null = null

const activeKind = computed(() => kinds.find((kind) => kind.value === store.logKind) ?? kinds[0]!)
const filteredLines = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return store.logLines
  return store.logLines.filter((line) => line.toLowerCase().includes(query))
})
const lineSummary = computed(() => {
  const total = store.logLines.length
  const shown = filteredLines.value.length
  return search.value.trim() ? `${shown} / ${total} 行` : `${total} 行`
})

async function scrollToBottom() {
  await nextTick()
  const el = logBox.value
  if (el) el.scrollTop = el.scrollHeight
}

async function refresh(showSpinner = true) {
  if (showSpinner) refreshing.value = true
  try {
    await store.loadLogs(store.logKind)
    lastUpdated.value = Date.now()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    refreshing.value = false
  }
}

watch(
  () => store.logKind,
  () => {
    void refresh()
  },
)

watch(
  () => store.logLines,
  () => {
    if (autoScroll.value) void scrollToBottom()
  },
  { flush: 'post' },
)

onMounted(() => {
  void refresh(false)
  timer = window.setInterval(() => {
    if (autoRefresh.value && store.activeTab === 'logs') void refresh(false)
  }, 3000)
})

onBeforeUnmount(() => {
  if (timer !== null) {
    window.clearInterval(timer)
    timer = null
  }
})

function setKind(kind: 'poll' | 'delivery' | 'engine' | 'app') {
  store.logKind = kind
}

async function copyLogs() {
  try {
    await navigator.clipboard.writeText(filteredLines.value.join('\n'))
    message.success('已复制当前日志')
  } catch {
    message.warning('复制失败，请选中日志手动复制')
  }
}
</script>

<template>
  <div class="logs-page">
    <section class="panel logs-panel">
      <div class="panel-head">
        <div>
          <span class="kicker">后台记录</span>
          <h3>{{ activeKind.file }}</h3>
          <p>保留最近 200 行；下拉里的行号只是当前视图的序号。</p>
        </div>
        <div class="panel-actions">
          <div class="segmented" role="group" aria-label="日志类型">
            <button
              v-for="kind in kinds"
              :key="kind.value"
              :class="{ active: store.logKind === kind.value }"
              @click="setKind(kind.value)"
            >
              {{ kind.label }}
            </button>
          </div>
          <n-button size="small" :loading="refreshing" @click="refresh()">
            <template #icon><AppIcon name="refresh" :size="14" /></template>
            刷新
          </n-button>
        </div>
      </div>

      <div class="logs-toolbar">
        <div class="search-field">
          <AppIcon name="search" :size="14" />
          <input v-model="search" type="search" placeholder="在日志里搜索关键词" aria-label="搜索日志" />
        </div>
        <label class="switch-label">
          <n-switch v-model:value="autoRefresh" size="small" />
          <span>每 3 秒刷新</span>
        </label>
        <label class="switch-label">
          <n-switch v-model:value="autoScroll" size="small" />
          <span>跟随末尾</span>
        </label>
        <span class="logs-count">{{ lineSummary }}</span>
        <n-button size="small" @click="copyLogs">
          <template #icon><AppIcon name="copy" :size="14" /></template>
          复制
        </n-button>
      </div>

      <div ref="logBox" class="log-console" role="log" aria-live="polite">
        <div v-if="!filteredLines.length" class="log-empty">
          {{ search.trim() ? '没有匹配的日志行。' : '（空）' }}
        </div>
        <div v-for="(line, index) in filteredLines" v-else :key="index" class="log-line">
          <span class="log-no">{{ index + 1 }}</span>
          <span class="log-text">{{ line }}</span>
        </div>
      </div>

      <p class="logs-foot">
        当前文件：{{ activeKind.file }}
        <span v-if="lastUpdated">· 最后刷新 {{ formatDateTime(lastUpdated) }}</span>
        <span v-if="!autoRefresh">· 自动刷新已关闭</span>
      </p>
    </section>
  </div>
</template>

<style scoped>
.logs-page {
  display: flex;
  flex-direction: column;
}

.logs-panel {
  padding: var(--panel-pad);
}

.segmented button {
  padding: 4px 10px;
}

.logs-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}

.search-field {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 220px;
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

.switch-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--ink-2);
}

.logs-count {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.log-console {
  margin-top: 14px;
  height: calc(100vh - 260px);
  min-height: 220px;
  max-height: 760px;
  overflow-y: auto;
  border-radius: 2px;
  border: 1px solid var(--line);
  background:
    linear-gradient(0deg, color-mix(in srgb, var(--console-ink) 4%, transparent) 1px, transparent 1px) 0 0 / 100% 22px,
    var(--console-bg);
  color: var(--console-ink);
  padding: 10px 4px 10px 0;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.7;
}

.log-line {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 1px 14px 1px 0;
  border-left: 2px solid transparent;
}

.log-line:hover {
  border-left-color: var(--brand);
  background: color-mix(in srgb, var(--brand) 6%, transparent);
}

.log-no {
  width: 40px;
  flex: 0 0 auto;
  text-align: right;
  color: var(--console-dim);
  user-select: none;
  font-variant-numeric: tabular-nums;
}

.log-text {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.log-empty {
  padding: 30px 18px;
  color: var(--console-dim);
}

.logs-foot {
  margin: 9px 0 0;
  font-size: 10.5px;
  color: var(--muted);
  font-family: var(--font-mono);
}

@media (max-width: 900px) {
  .logs-count {
    margin-left: 0;
  }
  .search-field {
    width: 190px;
  }
  .log-console {
    height: calc(100vh - 300px);
  }
}
</style>
