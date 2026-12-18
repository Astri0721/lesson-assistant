<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NTag } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import type { PollEvent } from '@/types'

const store = useAppStore()

const pollSeconds = ref(15)
const stableValue = ref(2)
const bridgeSeconds = ref(8)

// 滑杆拖动时只更新本地，松手（500ms 无变化）再提交
let pollTimer: ReturnType<typeof setTimeout> | undefined
let stableTimer: ReturnType<typeof setTimeout> | undefined
let bridgeTimer: ReturnType<typeof setTimeout> | undefined

const control = computed(() => store.control)
// 从快照同步滑杆（SSE 推送的期望值）
import { watch } from 'vue'
watch(
  () => control.value?.pollIntervalMs,
  (v) => {
    if (v) pollSeconds.value = Math.round(v / 1000)
  },
  { immediate: true },
)
watch(
  () => control.value?.stablePolls,
  (v) => {
    if (v) stableValue.value = v
  },
  { immediate: true },
)
watch(
  () => control.value?.bridgePollMs,
  (v) => {
    if (v) bridgeSeconds.value = Math.round(v / 1000)
  },
  { immediate: true },
)

function commitPoll(value: number) {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = setTimeout(() => void store.setControl({ pollIntervalMs: value * 1000 }), 500)
}
function commitStable(value: number) {
  if (stableTimer) clearTimeout(stableTimer)
  stableTimer = setTimeout(() => void store.setControl({ stablePolls: value }), 500)
}
function commitBridge(value: number) {
  if (bridgeTimer) clearTimeout(bridgeTimer)
  bridgeTimer = setTimeout(() => void store.setControl({ bridgePollMs: value * 1000 }), 500)
}

const engineCourseMap = computed(() => {
  const engine = store.snapshot?.engine.raw
  if (!engine || typeof engine !== 'object') return null
  return (engine as { coursemap?: { enabled?: boolean; pollIntervalMs?: number; stablePolls?: number; entryFound?: boolean } }).coursemap
})

const applyHint = computed(() => {
  const cm = engineCourseMap.value
  if (!cm) return '桥接未上报心跳：设置先写入控制文件，桥接上线后自动生效'
  if (cm.entryFound === false) return '未找到 coursemap 条目：开关只能写控制文件，需重启 DSH'
  return '引擎生效：间隔 ' + (cm.pollIntervalMs ?? 0) / 1000 + 's · 稳定 ' + (cm.stablePolls ?? 0) + ' 次 · 开关 ' + (cm.enabled ? '开' : '关') + '（热更新，无需重启）'
})

const columns: DataTableColumns<PollEvent> = [
  {
    title: '时间',
    key: 'at',
    width: 90,
    render: (row) => String(row.at ?? '').slice(11, 19),
  },
  { title: '类型', key: 'kind', width: 100 },
  {
    title: '进程',
    key: 'proc',
    width: 110,
    render: (row) => row.proc ?? '',
  },
  { title: '标题', key: 'title', ellipsis: { tooltip: true }, render: (row) => row.title ?? '' },
  {
    title: '结果',
    key: 'result',
    width: 240,
    render: (row) => {
      if (row.kind === 'classify' && row.result && typeof row.result === 'object') {
        const r = row.result as { isCourse?: boolean; subject?: string }
        if (r.isCourse === false) return h(NTag, { size: 'small', type: 'warning', bordered: false }, { default: () => '非课程' })
        return h(NTag, { size: 'small', type: 'success', bordered: false }, { default: () => r.subject ?? '?' })
      }
      if (row.kind === 'fetch') {
        return h('span', 'bvid ' + (row.bvid ?? '') + ' · 弹幕 ' + (row.danmaku ?? 0) + ' · 评论 ' + (row.comments ?? 0))
      }
      if (row.kind === 'fetchError' || row.kind === 'error') {
        return h(NTag, { size: 'small', type: 'error', bordered: false }, { default: () => String(row.message ?? '错误').slice(0, 40) })
      }
      if (row.kind === 'browser') return h(NTag, { size: 'small', bordered: false }, { default: () => '新标题' })
      return ''
    },
  },
]
</script>

<template>
  <n-space vertical :size="16" style="padding: 18px 0">
    <n-card title="当前前台窗口" size="small">
      <n-descriptions :column="2" size="small">
        <n-descriptions-item label="标题" :span="2">
          {{ store.snapshot?.foreground?.title || '（读取失败）' }}
        </n-descriptions-item>
        <n-descriptions-item label="进程">
          {{ store.snapshot?.foreground?.proc || '未知' }}
        </n-descriptions-item>
        <n-descriptions-item label="采样时间">
          {{ store.snapshot?.foreground ? new Date(store.snapshot.foreground.at).toLocaleTimeString('zh-CN', { hour12: false }) : '—' }}
        </n-descriptions-item>
      </n-descriptions>
      <n-text v-if="control && !control.enabled" depth="3" style="font-size: 12px">应用已关闭 → 不生成笔记</n-text>
    </n-card>

    <n-card title="调试轮询" size="small">
      <n-space vertical :size="14">
        <n-space align="center" :size="14">
          <n-text depth="2" style="width: 110px">检测间隔 {{ pollSeconds }}s</n-text>
          <n-slider v-model:value="pollSeconds" :min="5" :max="120" :step="1" style="flex: 1" @update:value="commitPoll" />
        </n-space>
        <n-space align="center" :size="14">
          <n-text depth="2" style="width: 110px">连续稳定 {{ stableValue }} 次</n-text>
          <n-slider v-model:value="stableValue" :min="1" :max="5" :step="1" style="flex: 1" @update:value="commitStable" />
        </n-space>
        <n-space align="center" :size="14">
          <n-text depth="2" style="width: 110px">桥接扫描 {{ bridgeSeconds }}s</n-text>
          <n-slider v-model:value="bridgeSeconds" :min="2" :max="60" :step="1" style="flex: 1" @update:value="commitBridge" />
        </n-space>
        <n-text depth="3" style="font-size: 12px">{{ applyHint }}</n-text>
      </n-space>
    </n-card>

    <n-card title="观察与处理流水（来源 poll.log）" size="small">
      <n-data-table :columns="columns" :data="store.snapshot?.events ?? []" :bordered="false" size="small" :max-height="420" />
      <n-empty v-if="!(store.snapshot?.events?.length)" description="暂无观察记录（前台不是浏览器时不会记录）" style="padding: 20px 0" />
    </n-card>
  </n-space>
</template>