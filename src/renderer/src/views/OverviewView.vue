<script setup lang="ts">
import { computed, h } from 'vue'
import { NTag } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import type { SubjectInfo } from '@/types'

const store = useAppStore()

const subjects = computed(() => store.subjects)
const notes = computed(() => store.notes)
const ledger = computed(() => store.snapshot?.notes.ledger)
const dsh = computed(() => store.snapshot?.dsh)
const dshReady = computed(() => {
  const env = dsh.value
  if (!env) return true
  return (
    Boolean(env.cli) &&
    env.profileExists &&
    env.plugins.every((plugin) => plugin.installed && plugin.configured)
  )
})

const columns: DataTableColumns<SubjectInfo> = [
  { title: '学科', key: 'subject', render: (row) => h('b', row.subject) },
  { title: '视频', key: 'videos', width: 70 },
  { title: '笔记', key: 'notes', width: 70 },
  {
    title: 'Word',
    key: 'docx',
    width: 120,
    render: (row) =>
      row.docx.exists
        ? h(
            NTag,
            { size: 'small', type: 'success', bordered: false },
            { default: () => 'docx ' + Math.round((row.docx.bytes ?? 0) / 1024) + 'KB' },
          )
        : h(
            NTag,
            { size: 'small', type: 'warning', bordered: false },
            { default: () => '无 docx' },
          ),
  },
  {
    title: '更新时间',
    key: 'updatedAt',
    width: 170,
    render: (row) => (row.docx.updatedAt ? new Date(row.docx.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '—'),
  },
]

function fmtTime(ts?: number) {
  if (!ts) return '—'
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}
</script>

<template>
  <n-space vertical :size="16" style="padding: 18px 0">
    <n-alert v-if="!dshReady" type="warning" title="还差一步：检查 DSH 环境">
      <n-space align="center" :size="10">
        <n-text>还没有找到完整的 DSH 环境或课程插件。</n-text>
        <n-button size="small" type="primary" @click="store.activeTab = 'settings'">去设置</n-button>
      </n-space>
    </n-alert>
    <n-grid :cols="6" :x-gap="12" responsive="screen">
      <n-gi span="2 s:3 m:1">
        <n-card size="small">
          <n-statistic label="学科数">
            {{ subjects.length }}
            <template #suffix><span style="font-size: 12px; color: #999">{{ subjects.map((s) => s.subject).join(' · ') }}</span></template>
          </n-statistic>
        </n-card>
      </n-gi>
      <n-gi span="2 s:3 m:1">
        <n-card size="small">
          <n-statistic label="笔记数" :value="notes.length" />
        </n-card>
      </n-gi>
      <n-gi span="2 s:3 m:1">
        <n-card size="small">
          <n-statistic label="已投递" :value="ledger?.counts.delivered ?? 0" />
        </n-card>
      </n-gi>
      <n-gi span="2 s:3 m:1">
        <n-card size="small">
          <n-statistic label="基线 / 失败" :value="(ledger?.counts.baseline ?? 0) + ' / ' + (ledger?.counts.failed ?? 0)">
            <template #suffix><span style="font-size: 12px; color: #999">放弃 {{ ledger?.counts.gaveup ?? 0 }}</span></template>
          </n-statistic>
        </n-card>
      </n-gi>
      <n-gi span="2 s:3 m:1">
        <n-card size="small">
          <n-statistic label="检测间隔" :value="(store.control?.pollIntervalMs ?? 15000) / 1000 + 's'">
            <template #suffix><span style="font-size: 12px; color: #999">引擎生效见「实时轮询」</span></template>
          </n-statistic>
        </n-card>
      </n-gi>
      <n-gi span="2 s:3 m:1">
        <n-card size="small">
          <n-statistic label="最后刷新" :value="fmtTime(store.snapshot?.at)" />
        </n-card>
      </n-gi>
    </n-grid>

    <n-card title="学科与产出" size="small">
      <n-data-table :columns="columns" :data="subjects" :bordered="false" size="small" />
    </n-card>

    <n-card title="台账" size="small">
      <n-text depth="3" style="font-size: 13px">
        共 {{ ledger?.total ?? 0 }} 条 · 已交付 {{ ledger?.counts.delivered ?? 0 }} · 基线
        {{ ledger?.counts.baseline ?? 0 }} · 失败 {{ ledger?.counts.failed ?? 0 }} · 放弃
        {{ ledger?.counts.gaveup ?? 0 }}
        {{ ledger?.primed ? ' · 已初始化' : ' · 未初始化' }}
      </n-text>
    </n-card>
  </n-space>
</template>
