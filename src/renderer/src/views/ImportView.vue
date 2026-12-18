<script setup lang="ts">
import { computed, ref } from 'vue'
import { useMessage } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import type { ImportResult } from '@/types'

const store = useAppStore()
const message = useMessage()
const input = ref('')
const resolving = ref(false)
const maxEpisodes = ref(20)
const autoDeliver = ref(false)

const progress = computed(() => store.importProgress)

const resultColumns: DataTableColumns<ImportResult> = [
  {
    title: '集',
    key: 'index',
    width: 70,
    render: (row) => '第' + row.index + '集',
  },
  { title: '标题', key: 'title', ellipsis: { tooltip: true } },
  {
    title: '结果',
    key: 'ok',
    width: 240,
    render: (row) =>
      row.skipped ? '⏭ 跳过（' + (row.message ?? '') + '）' : row.ok ? '✅ ' + (row.subject ?? '') : '❌ ' + (row.message ?? ''),
  },
]
const stateText = computed(() => {
  const map: Record<string, string> = {
    idle: '没有任务',
    pending: '已排队，等待引擎领取',
    running: '执行中',
    done: '已完成',
    cancelled: '已取消',
    error: '出错停止',
  }
  return map[progress.value?.state ?? 'idle'] ?? '没有任务'
})

const percent = computed(() => {
  const total = progress.value?.total ?? 0
  const done = progress.value?.done ?? 0
  return total > 0 ? Math.round((done / total) * 100) : 0
})

async function resolve() {
  if (!input.value.trim()) {
    message.warning('请先粘贴 B 站链接或 BV 号')
    return
  }
  resolving.value = true
  try {
    const result = await store.resolveImport(input.value.trim())
    maxEpisodes.value = Math.min(result.limits.defaultMax, result.limits.hardMax)
    message.success('解析成功：共 ' + result.collection.count + ' 集')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    resolving.value = false
  }
}

function selectAll() {
  if (!store.resolved) return
  store.importSelected = store.resolved.episodes.map((ep) => ep.index)
}
function selectNone() {
  store.importSelected = []
}
function selectNew() {
  if (!store.resolved) return
  store.importSelected = store.resolved.episodes.filter((ep) => !ep.imported).map((ep) => ep.index)
}

const selectedCount = computed(() => store.importSelected.length)
const overLimit = computed(() => selectedCount.value > maxEpisodes.value)
const failedIndices = computed(() => {
  const rows = progress.value?.results ?? []
  return [...new Set(rows.filter((row) => !row.ok && !row.skipped).map((row) => row.index))]
})
const retryableFailed = computed(() => {
  if (!store.resolved) return []
  const failed = new Set(failedIndices.value)
  return store.resolved.episodes.filter((ep) => failed.has(ep.index)).map((ep) => ep.index)
})

async function start() {
  if (!store.resolved || selectedCount.value === 0) {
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
  if (!store.resolved) {
    message.warning('请先重新解析同一个链接，再重试失败集')
    return
  }
  if (retryableFailed.value.length === 0) {
    message.warning('当前解析结果里没有可重试的失败集')
    return
  }
  store.importSelected = [...retryableFailed.value]
  if (maxEpisodes.value < store.importSelected.length) maxEpisodes.value = store.importSelected.length
  await start()
}

async function cancel() {
  try {
    await store.cancelImport()
    message.success('已请求取消：当前这一集处理完就停')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <n-space vertical :size="16" style="padding: 18px 0">
    <n-card title="批量导入（课程合辑 / 分P 逐集补笔记）" size="small">
      <n-space :size="10" align="center" :wrap="true">
        <n-input
          v-model:value="input"
          placeholder="https://www.bilibili.com/video/BV1xx411c7mD 或 space.bilibili.com/123/channel/collectiondetail?sid=456"
          style="flex: 1; min-width: 320px"
          @keydown.enter="resolve"
        />
        <n-button type="primary" :loading="resolving" @click="resolve">解析</n-button>
      </n-space>
      <n-text depth="3" style="font-size: 12px; display: block; margin-top: 6px">
        支持：BV 号、视频页链接（带 ?p=N 默认只勾那一集）、空间「合集 / 系列」链接。收藏夹 / 稍后再看需要登录 Cookie，暂不支持。
      </n-text>
    </n-card>

    <n-card v-if="store.resolved" size="small">
      <template #header>
        <n-space align="center" justify="space-between" :wrap="true">
          <n-space :size="6" align="baseline">
            <n-text strong>{{ store.resolved.collection.title || '(未命名)' }}</n-text>
            <n-text depth="3" style="font-size: 12px">
              · {{ store.resolved.collection.kind }} · 共 {{ store.resolved.collection.count }} 集 · 已勾选
              {{ selectedCount }}
            </n-text>
          </n-space>
          <n-space :size="8">
            <n-button size="small" @click="selectAll">全选</n-button>
            <n-button size="small" @click="selectNone">全不选</n-button>
            <n-button size="small" @click="selectNew">只选未导入</n-button>
          </n-space>
        </n-space>
      </template>

      <n-alert
        v-if="store.resolved.collection.kind === 'multipart'"
        type="warning"
        :bordered="false"
        style="margin-bottom: 10px"
      >
        ⚠️ 这是「单个视频的多个分P」：每个分P 各自生成一篇笔记，弹幕按该分P 自己的 cid 抓取（比自动记录更准）；简介与热评是整个视频共用的。链接没带 ?p=N 时默认只勾 P1，建议先导入 5–10 集看看效果。
      </n-alert>

      <div style="max-height: 320px; overflow: auto; border: 1px solid #eee; border-radius: 6px">
        <n-checkbox-group v-model:value="store.importSelected">
          <n-space vertical :size="0">
            <div
              v-for="ep in store.resolved.episodes"
              :key="ep.index"
              style="padding: 7px 12px; border-bottom: 1px solid #f4f6f9"
            >
              <n-checkbox :value="ep.index">
                <n-space :size="6" align="baseline">
                  <n-text style="font-size: 13px">P{{ ep.index }} {{ ep.title }}</n-text>
                  <n-text depth="3" style="font-size: 12px">
                    · {{ ep.duration > 0 ? Math.round(ep.duration / 60) + ' 分钟' : '时长未知' }}
                  </n-text>
                  <n-tag v-if="ep.imported" size="small" type="success" :bordered="false">已导入</n-tag>
                </n-space>
              </n-checkbox>
            </div>
          </n-space>
        </n-checkbox-group>
      </div>

      <n-space :size="12" align="center" :wrap="true" style="margin-top: 12px">
        <n-text depth="2" style="font-size: 13px">本次最多</n-text>
        <n-input-number v-model:value="maxEpisodes" :min="1" :max="store.resolved.limits.hardMax" size="small" style="width: 90px" />
        <n-text depth="2" style="font-size: 13px">集</n-text>
        <n-checkbox v-model:checked="autoDeliver">导入后自动投递到新会话（默认只写笔记）</n-checkbox>
        <n-button type="primary" :loading="store.importing" :disabled="overLimit || selectedCount === 0" @click="start">
          开始导入 {{ selectedCount }} 集
        </n-button>
      </n-space>
      <n-alert v-if="overLimit" type="warning" :bordered="false" style="margin-top: 10px">
        已勾选 {{ selectedCount }} 集，超过本次上限 {{ maxEpisodes }} 集。请减少勾选，或调高上限后再导入（不会自动截断）。
      </n-alert>
      <n-text depth="3" style="font-size: 12px; display: block; margin-top: 6px">
        每集约 20–60 秒（抓弹幕/评论 + 两次 LLM 调用），串行执行；导入期间后台自动检测临时挂起，避免手册并发写。
      </n-text>
    </n-card>

    <n-card title="任务进度" size="small">
      <n-space align="center" justify="space-between">
        <n-space :size="6" align="baseline">
          <n-text strong>{{ progress?.collection?.title ?? '当前没有导入任务' }}</n-text>
          <n-text depth="3" style="font-size: 12px">· {{ stateText }}</n-text>
        </n-space>
        <n-space :size="10" align="center">
          <n-text depth="3" style="font-size: 12px">{{ progress?.done ?? 0 }}/{{ progress?.total ?? 0 }}（{{ percent }}%）</n-text>
          <n-button
            v-if="failedIndices.length > 0 && progress && ['done', 'error', 'cancelled'].includes(progress.state ?? '')"
            size="small"
            type="warning"
            ghost
            @click="retryFailed"
          >
            重新导入失败集（{{ failedIndices.length }}）
          </n-button>
          <n-button
            size="small"
            type="error"
            ghost
            :disabled="!progress || (progress.state !== 'running' && progress.state !== 'pending')"
            @click="cancel"
          >
            取消
          </n-button>
        </n-space>
      </n-space>
      <n-progress
        type="line"
        :percentage="percent"
        :show-indicator="false"
        style="margin-top: 10px"
        :status="progress?.state === 'error' ? 'error' : 'default'"
      />
      <n-text v-if="progress?.current" depth="3" style="font-size: 12px; display: block; margin-top: 6px">
        当前：第 {{ progress.current.index }} 集 · {{ progress.current.title }}
      </n-text>
      <n-text v-else-if="progress?.state === 'done'" depth="3" style="font-size: 12px; display: block; margin-top: 6px">
        全部处理完毕{{ progress.errors > 0 ? '（失败 ' + progress.errors + ' 集）' : '' }}
      </n-text>
      <n-data-table
        v-if="progress?.results?.length"
        :columns="resultColumns"
        :data="progress.results.slice(-40).reverse()"
        :bordered="false"
        size="small"
        style="margin-top: 10px"
      />
    </n-card>
  </n-space>
</template>
