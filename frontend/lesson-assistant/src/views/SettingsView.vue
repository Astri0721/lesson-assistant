<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'

const store = useAppStore()

const envRows = computed(() => {
  const env = store.snapshot?.env
  return [
    { label: '工作区 / 输出目录', value: env?.outputDir ?? '' },
    { label: '手册源目录', value: env?.manualsDir ?? '' },
    { label: '笔记中心', value: env?.notesDir ?? '' },
    { label: 'python', value: env?.python ?? '（未找到：Word 不会重建）' },
    { label: 'md2docx.py', value: env?.md2docx ?? '（未找到）' },
    { label: 'DSH 界面', value: env?.dshGui ?? '' },
  ]
})

const engineJson = computed(() => {
  const raw = store.snapshot?.engine.raw
  return raw ? JSON.stringify(raw, null, 2) : '（引擎未上报心跳：桥接插件未加载或 DSH 未启动）'
})

const logText = computed(() => store.logLines.join('\n') || '（空）')

onMounted(() => {
  void store.loadLogs('poll')
})
watch(
  () => store.logKind,
  (kind) => {
    void store.loadLogs(kind)
  },
)
</script>

<template>
  <n-space vertical :size="16" style="padding: 18px 0">
    <n-card title="设置与环境" size="small">
      <n-descriptions :column="1" size="small" bordered>
        <n-descriptions-item v-for="row in envRows" :key="row.label" :label="row.label">
          <n-text style="font-family: Consolas, monospace; font-size: 12px">{{ row.value }}</n-text>
        </n-descriptions-item>
      </n-descriptions>
    </n-card>

    <n-card title="引擎快照（.state/engine.json，由桥接插件每 5s 写入）" size="small">
      <n-code :code="engineJson" language="json" word-wrap style="max-height: 320px" />
    </n-card>

    <n-card title="日志" size="small">
      <template #header-extra>
        <n-radio-group v-model:value="store.logKind" size="small">
          <n-radio-button value="poll">poll.log</n-radio-button>
          <n-radio-button value="delivery">delivery.log</n-radio-button>
          <n-radio-button value="engine">engine.json</n-radio-button>
        </n-radio-group>
      </template>
      <n-log :log="logText" :font-size="12" style="height: 360px" />
    </n-card>
  </n-space>
</template>
