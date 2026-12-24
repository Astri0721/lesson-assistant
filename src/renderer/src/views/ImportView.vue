<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { useDialog, useMessage } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import type { ImportResult } from '@/types'
import { formatDuration } from '@/utils/format'
import { importStateInfo } from '@/utils/status'
import AppIcon from '@/components/AppIcon.vue'

const store = useAppStore()
const message = useMessage()
const dialog = useDialog()

const { importInput: input, importLimit: maxEpisodes, importDelivery: autoDeliver } = storeToRefs(store)
const resolving = ref(false)
const episodeScope = ref<'all' | 'new'>('all')
const resultFilter = ref<'all' | 'failed' | 'skipped'>('all')

const progress = computed(() => store.importProgress)
const resolved = computed(() => store.resolved)
const stateInfo = computed(() => importStateInfo(progress.value?.state))
const terminal = computed(() => Boolean(progress.value && ['done', 'error', 'cancelled'].includes(progress.value.state ?? '')))
const canCancel = computed(() => Boolean(progress.value && ['running', 'pending'].includes(progress.value.state ?? '')))

const selectedCount = computed(() => store.importSelected.length)
const overLimit = computed(() => selectedCount.value > maxEpisodes.value)
const percent = computed(() => {
  const total = progress.value?.total ?? 0
  const done = progress.value?.done ?? 0
  return total > 0 ? Math.round((done / total) * 100) : 0
})

const visibleEpisodes = computed(() => {
  if (!resolved.value) return []
  if (episodeScope.value === 'new') return resolved.value.episodes.filter((episode) => !episode.imported)
  return resolved.value.episodes
})

const reverseResults = computed<ImportResult[]>(() => [...(progress.value?.results ?? [])].reverse())
const resultCounts = computed(() => ({
  all: reverseResults.value.length,
  failed: reverseResults.value.filter((row) => !row.ok && !row.skipped).length,
  skipped: reverseResults.value.filter((row) => row.skipped).length,
}))
const visibleResults = computed(() => {
  if (resultFilter.value === 'failed') return reverseResults.value.filter((row) => !row.ok && !row.skipped)
  if (resultFilter.value === 'skipped') return reverseResults.value.filter((row) => row.skipped)
  return reverseResults.value
})

function kindLabel(kind: string): string {
  const map: Record<string, string> = { multipart: '分P视频', collection: '合集', series: '系列', video: '单视频' }
  return map[kind] ?? kind
}

function resultMessage(row: ImportResult): string {
  if (row.skipped) return '跳过' + (row.message ? '：' + row.message : '')
  if (row.ok) return row.subject ? '归入「' + row.subject + '」' : '已生成'
  return '失败' + (row.message ? '：' + row.message : '')
}

async function pasteFromClipboard() {
  try {
    const text = await navigator.clipboard.readText()
    if (text.trim()) {
      input.value = text.trim()
      message.success('已粘贴剪贴板里的链接')
    }
  } catch {
    message.warning('读取剪贴板失败，请手动粘贴')
  }
}

async function resolve() {
  if (!input.value.trim()) {
    message.warning('请先粘贴 B 站链接或 BV 号')
    return
  }
  resolving.value = true
  try {
    const result = await store.resolveImport(input.value.trim())
    maxEpisodes.value = Math.min(result.limits.defaultMax, result.limits.hardMax)
    episodeScope.value = 'all'
    resultFilter.value = 'all'
    message.success('解析成功：共 ' + result.collection.count + ' 集')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    resolving.value = false
  }
}

function selectAll() {
  if (!resolved.value) return
  store.importSelected = resolved.value.episodes.map((episode) => episode.index)
}
function selectNone() {
  store.importSelected = []
}
function selectNew() {
  if (!resolved.value) return
  store.importSelected = resolved.value.episodes.filter((episode) => !episode.imported).map((episode) => episode.index)
}

async function start() {
  if (!resolved.value || selectedCount.value === 0) {
    message.warning('没有勾选任何一集')
    return
  }
  if (overLimit.value) {
    message.warning('已勾选 ' + selectedCount.value + ' 集，超过本次上限 ' + maxEpisodes.value + ' 集')
    return
  }
  try {
    const result = await store.startImport(maxEpisodes.value, autoDeliver.value)
    message.success(
      '已排队 ' + result.queued + ' 集' + (result.engineFresh ? '，引擎会逐集处理' : '；引擎离线，启动 DSH 后自动开始'),
    )
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function retryFailed() {
  const job = progress.value
  if (!job || store.importing) return
  const limit = maxEpisodes.value
  dialog.warning({
    title: '重试原任务的失败集？',
    content: `《${job.collection?.title || '原任务'}》共失败 ${job.errors} 集，本次上限 ${limit} 集。沿用原投递设置。`,
    positiveText: '确认重试',
    negativeText: '取消',
    onPositiveClick: async () => {
      store.importing = true
      try {
        const result = await window.lessonApi.retryImport(job.jobId, limit)
        message.success('已重新排队 ' + result.queued + ' 集')
        await store.refresh()
      } catch (error) {
        message.error(String(error))
      } finally {
        store.importing = false
      }
    },
  })
}

function cancel() {
  if (!canCancel.value) return
  dialog.warning({
    title: '取消这次导入？',
    content: '当前这一集处理完之后会停下来，已经生成的笔记会保留。',
    positiveText: '取消导入',
    negativeText: '继续跑',
    onPositiveClick: async () => {
      try {
        await store.cancelImport()
        message.success('已请求取消：当前这一集处理完就停')
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      }
    },
  })
}
</script>

<template>
  <div class="import-page">
    <section class="panel link-panel">
      <div class="panel-head">
        <div>
          <span class="kicker">补课入口</span>
          <h3>把一整个合集，慢慢补成笔记</h3>
          <p>支持 BV 号、视频页链接（带 ?p=N 默认只勾那一集）、空间「合集 / 系列」链接。</p>
        </div>
      </div>
      <div class="link-row">
        <n-input
          v-model:value="input"
          size="large"
          placeholder="https://www.bilibili.com/video/BV1xx411c7mD 或 space.bilibili.com/123/channel/collectiondetail?sid=456"
          @keydown.enter="resolve"
        />
        <n-button size="large" @click="pasteFromClipboard">粘贴</n-button>
        <n-button size="large" type="primary" :loading="resolving" @click="resolve">解析</n-button>
      </div>
      <p class="field-hint">收藏夹 / 稍后再看需要登录 Cookie，暂时不支持。</p>
    </section>

    <section v-if="resolved" class="panel resolved-panel">
      <div class="panel-head">
        <div>
          <h3>{{ resolved.collection.title || '(未命名)' }}</h3>
          <p>{{ kindLabel(resolved.collection.kind) }} · 共 {{ resolved.collection.count }} 集 · 已勾选 {{ selectedCount }} 集</p>
        </div>
        <div class="panel-actions">
          <n-button size="small" @click="selectAll">全选</n-button>
          <n-button size="small" @click="selectNone">全不选</n-button>
          <n-button size="small" @click="selectNew">只选未导入</n-button>
        </div>
      </div>

      <div v-if="resolved.collection.kind === 'multipart'" class="notice warn">
        <AppIcon name="alert" :size="15" />
        <span>
          <strong>这是单个视频的多个分 P。</strong> 每个分 P 各自生成一篇笔记，弹幕按该分 P 的 cid 抓取（比自动记录更准）；简介与热评是整个视频共用的。链接没带 ?p=N 时默认只勾 P1，建议先导入 5–10 集看看效果。
        </span>
      </div>

      <div class="episode-toolbar">
        <div class="pill-group">
          <button class="filter-pill" :class="{ active: episodeScope === 'all' }" @click="episodeScope = 'all'">
            全部 <span class="pill-count">{{ resolved.episodes.length }}</span>
          </button>
          <button class="filter-pill" :class="{ active: episodeScope === 'new' }" @click="episodeScope = 'new'">
            未导入 <span class="pill-count">{{ resolved.episodes.filter((ep) => !ep.imported).length }}</span>
          </button>
        </div>
        <span class="episode-count">{{ visibleEpisodes.length }} 集</span>
      </div>

      <div class="episode-list" aria-label="选择要导入的分集">
        <n-checkbox-group v-model:value="store.importSelected">
          <div class="episode-group">
            <n-checkbox v-for="episode in visibleEpisodes" :key="episode.index" :value="episode.index" class="episode-check">
              <span class="episode-main">
                <span class="episode-title"><span class="episode-p">P{{ episode.index }}</span> {{ episode.title }}</span>
                <span class="episode-meta">
                  {{ formatDuration(episode.duration) }}
                  <span v-if="episode.imported" class="subject-tag small">已导入</span>
                </span>
              </span>
            </n-checkbox>
            <div v-if="visibleEpisodes.length === 0" class="empty-inline compact">
              <p>这个筛选下没有分集。换回「全部」看看。</p>
            </div>
          </div>
        </n-checkbox-group>
      </div>

      <div class="import-controls">
        <div class="inline-field">
          <span>本次最多</span>
          <n-input-number
            v-model:value="maxEpisodes"
            :min="1"
            :max="resolved.limits.hardMax"
            size="small"
            style="width: 86px"
          />
          <span>集</span>
        </div>
        <n-checkbox v-model:checked="autoDeliver">导入后自动投递到新会话（默认只写笔记）</n-checkbox>
        <n-button type="primary" :loading="store.importing" :disabled="overLimit || selectedCount === 0" @click="start">
          开始导入 {{ selectedCount }} 集
        </n-button>
      </div>
      <div v-if="overLimit" class="notice warn">
        <AppIcon name="alert" :size="15" />
        <span>已勾选 {{ selectedCount }} 集，超过本次上限 {{ maxEpisodes }} 集。请减少勾选，或调高上限后再导入（不会自动截断）。</span>
      </div>
      <p class="field-hint">每集约 20–60 秒（抓弹幕 / 评论 + 两次 LLM 调用），串行执行；导入期间后台自动检测会临时挂起，避免手册并发写。</p>
    </section>

    <section class="panel progress-panel">
      <div class="panel-head">
        <div>
          <h3>任务进度</h3>
          <p>{{ progress?.collection?.title || '当前没有导入任务' }}</p>
        </div>
        <div class="panel-actions">
          <span class="status-badge" :class="`tone-${stateInfo.tone}`">{{ stateInfo.label }}</span>
          <n-button
            v-if="progress?.errors && terminal"
            :loading="store.importing"
            size="small"
            type="warning"
            ghost
            @click="retryFailed"
          >
            重新导入失败集（{{ progress.errors }}）
          </n-button>
          <n-button size="small" type="error" ghost :disabled="!canCancel" @click="cancel">取消</n-button>
        </div>
      </div>

      <template v-if="progress && progress.hasJob">
        <div class="progress-top">
          <span class="progress-fraction">{{ progress.done }}/{{ progress.total }}（{{ percent }}%）</span>
          <span v-if="progress.current" class="progress-current">
            当前：第 {{ progress.current.index }} 集 · {{ progress.current.title }}
          </span>
          <span v-else-if="progress.state === 'done'" class="progress-current">
            全部处理完毕{{ progress.errors > 0 ? '（失败 ' + progress.errors + ' 集）' : '' }}
          </span>
          <span v-else-if="progress.lastError" class="progress-current">{{ progress.lastError }}</span>
        </div>
        <n-progress
          type="line"
          :percentage="percent"
          :show-indicator="false"
          :height="8"
          :status="progress.state === 'error' ? 'error' : 'default'"
        />

        <template v-if="reverseResults.length">
          <div class="result-toolbar">
            <div class="pill-group">
              <button class="filter-pill" :class="{ active: resultFilter === 'all' }" @click="resultFilter = 'all'">
                全部 <span class="pill-count">{{ resultCounts.all }}</span>
              </button>
              <button class="filter-pill" :class="{ active: resultFilter === 'failed' }" @click="resultFilter = 'failed'">
                失败 <span class="pill-count">{{ resultCounts.failed }}</span>
              </button>
              <button class="filter-pill" :class="{ active: resultFilter === 'skipped' }" @click="resultFilter = 'skipped'">
                跳过 <span class="pill-count">{{ resultCounts.skipped }}</span>
              </button>
            </div>
            <span class="result-count">最近 {{ reverseResults.length }} 条结果</span>
          </div>
          <div class="result-list">
            <div v-for="row in visibleResults" :key="row.index" class="result-row">
              <span class="result-icon" :class="row.skipped ? 'is-muted' : row.ok ? 'is-ok' : 'is-err'">
                <AppIcon :name="row.skipped ? 'arrowRight' : row.ok ? 'check' : 'x'" :size="13" />
              </span>
              <span class="result-index">P{{ row.index }}</span>
              <span class="result-title">{{ row.title }}</span>
              <span class="result-message">{{ resultMessage(row) }}</span>
            </div>
            <div v-if="visibleResults.length === 0" class="empty-inline compact">
              <p>这个筛选下暂时没有结果。</p>
            </div>
          </div>
        </template>
      </template>
      <div v-else class="empty-inline compact">
        <p>还没有导入任务。解析一个链接，就能把整门课排进队列。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.import-page {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
}

.link-panel {
  padding: var(--panel-pad);
}

.link-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 9px;
  align-items: center;
}

.resolved-panel,
.progress-panel {
  padding: var(--panel-pad);
}

.resolved-panel .notice {
  margin-bottom: 13px;
}

.episode-toolbar,
.result-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.episode-count,
.result-count {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--muted);
}

.pill-count {
  margin-left: 3px;
  font-size: 10px;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.episode-list {
  margin-top: 8px;
  max-height: 290px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface-2);
  padding: 4px;
}

.episode-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.episode-check {
  display: flex !important;
  align-items: flex-start;
  width: 100%;
  padding: 7px 8px;
  border-radius: 2px;
  transition: background 160ms ease;
}

.episode-check:hover {
  background: var(--surface);
}

.episode-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  white-space: normal;
}

.episode-title {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.episode-p {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--muted);
  margin-right: 3px;
}

.episode-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 10.5px;
  color: var(--muted);
}

.import-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.import-controls .n-button {
  margin-left: auto;
}

.inline-field {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--ink-2);
}

.resolved-panel .notice.warn,
.progress-panel .notice.warn,
.import-page .field-hint {
  margin-top: 12px;
}

.progress-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.progress-fraction {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.progress-current {
  font-size: 11.5px;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.result-toolbar {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.result-list {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
}

.result-row {
  display: grid;
  grid-template-columns: 22px 38px minmax(100px, 1.2fr) minmax(120px, 1.6fr);
  align-items: start;
  gap: 8px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--line);
  font-size: 12px;
}

.result-row:last-child {
  border-bottom: none;
}

.result-icon {
  width: 20px;
  height: 20px;
  border-radius: 2px;
  display: grid;
  place-items: center;
  background: var(--muted-soft);
  color: var(--muted);
}

.result-icon.is-ok {
  color: var(--ok);
  background: var(--ok-soft);
}

.result-icon.is-err {
  color: var(--err);
  background: var(--err-soft);
}

.result-icon.is-muted {
  color: var(--faint);
  background: var(--muted-soft);
}

.result-index {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--muted);
  padding-top: 3px;
}

.result-title {
  color: var(--ink);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.result-message {
  color: var(--muted);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

@media (max-width: 980px) {
  .panel-head, .import-controls { flex-wrap: wrap; }
  .panel-head > div { min-width: 0; overflow-wrap: anywhere; }
  .link-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .import-controls .n-button {
    margin-left: 0;
  }
  .result-row {
    grid-template-columns: 22px 38px minmax(0, 1fr);
  }
  .result-message {
    grid-column: 3;
  }
}
</style>
