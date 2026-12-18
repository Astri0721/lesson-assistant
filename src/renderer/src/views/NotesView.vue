<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NTag, useDialog, useMessage } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import type { NoteSummary } from '@/types'
import { mdToHtml } from '@/utils/md'

const store = useAppStore()
const message = useMessage()
const dialog = useDialog()

const subjectFilter = ref<string | null>(null)
const moveSubject = ref<string | null>(null)
const allowCreate = ref(false)
const newSubject = ref('')
const busy = ref(false)

const filtered = computed(() => {
  const list = store.notes
  if (!subjectFilter.value) return list
  return list.filter((n) => n.subject === subjectFilter.value)
})

const subjectOptions = computed(() => store.subjects.map((s) => ({ label: s.subject, value: s.subject })))

const columns: DataTableColumns<NoteSummary> = [
  { title: '学科', key: 'subject', width: 100 },
  { title: '标题', key: 'title', ellipsis: { tooltip: true } },
  { title: '字数', key: 'chars', width: 70 },
  {
    title: '状态',
    key: 'status',
    width: 130,
    render: (row) => {
      const statusMap: Record<string, { label: string; type: 'success' | 'error' | 'warning' | 'info' | 'default' }> = {
        delivered: { label: '已投递', type: 'success' },
        failed: { label: '失败', type: 'error' },
        gaveup: { label: '已放弃', type: 'warning' },
        baseline: { label: '基线', type: 'info' },
        pending: { label: '待投递', type: 'default' },
        queued: { label: '排队中', type: 'info' },
      }
      const info = statusMap[row.status] ?? { label: row.status, type: 'default' as const }
      return h(
        NTag,
        { size: 'small', type: row.queued && row.status !== 'delivered' ? 'info' : info.type, bordered: false },
        { default: () => (row.queued && row.status !== 'delivered' ? '排队投递中' : info.label) },
      )
    },
  },
]

const current = computed(() => store.noteSummary(store.selectedId))
const previewHtml = computed(() => (store.previewMode ? mdToHtml(store.editorBody) : ''))
const dirty = computed(() => Boolean(current.value) && store.editorBody !== store.savedBody)

async function onSelect(row: NoteSummary) {
  if (row.id === store.selectedId) return
  if (dirty.value) {
    dialog.warning({
      title: '当前笔记有未保存的修改',
      content: '切换笔记会丢失这些修改，确定切换吗？',
      positiveText: '放弃修改并切换',
      negativeText: '取消',
      onPositiveClick: async () => {
        await store.selectNote(row.id)
        moveSubject.value = row.subject
      },
    })
    return
  }
  await store.selectNote(row.id)
  moveSubject.value = row.subject
}

async function save() {
  busy.value = true
  try {
    const result = await store.saveNote()
    const docx = (result as { docx?: { ok?: boolean; error?: string } }).docx
    message.success(docx?.ok ? '已保存，Word 已更新' : '已保存（Word 未更新：' + (docx?.error ?? '未知') + '）')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    busy.value = false
  }
}

function remove() {
  dialog.warning({
    title: '删除这篇笔记？',
    content: '会同时清理手册块、state.json、台账、笔记中心文件与 Word。',
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await store.removeNote()
        message.success('已删除')
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      }
    },
  })
}

async function redeliver() {
  try {
    const result = (await store.redeliverNote()) as { queued?: boolean; duplicate?: boolean; message?: string }
    if (result?.duplicate) message.info(result.message ?? '这篇笔记已在投递队列中')
    else message.success(result?.message ?? '已排入队列，引擎会逐集处理')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function recategorize() {
  if (dirty.value) {
    message.warning('请先保存当前修改，再改学科')
    return
  }
  const target = allowCreate.value ? newSubject.value.trim() : (moveSubject.value ?? '')
  if (!target) {
    message.warning('请选择或填写目标学科')
    return
  }
  dialog.warning({
    title: '改学科到「' + target + '」？',
    content: '会同步手册、state.json、台账、笔记中心与 Word。',
    positiveText: '确认',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await store.recategorize(target, allowCreate.value)
        message.success('已改到「' + target + '」')
        store.selectedId = ''
        store.editorBody = ''
        store.savedBody = ''
        allowCreate.value = false
        newSubject.value = ''
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      }
    },
  })
}
</script>

<template>
  <n-grid :cols="5" :x-gap="14" responsive="screen" style="padding: 18px 0">
    <n-gi span="5 m:2">
      <n-card title="笔记列表" size="small">
        <template #header-extra>
          <n-select
            v-model:value="subjectFilter"
            :options="subjectOptions"
            clearable
            placeholder="全部学科"
            size="small"
            style="width: 140px"
          />
        </template>
        <n-data-table
          :columns="columns"
          :data="filtered"
          :bordered="false"
          size="small"
          :max-height="560"
          :row-key="(row: NoteSummary) => row.id"
          :row-props="(row: NoteSummary) => ({ style: row.id === store.selectedId ? 'background:#f0f6ff' : '', onClick: () => onSelect(row) })"
        />
      </n-card>
    </n-gi>

    <n-gi span="5 m:3">
      <n-card size="small">
        <template #header>
          <n-space align="center" justify="space-between" :wrap="true">
            <n-space :size="6" align="baseline">
              <n-text strong>{{ current?.title ?? '未选择笔记' }}</n-text>
              <n-text v-if="current" depth="3" style="font-size: 12px">· {{ current.subject }} · {{ current.chars }} 字</n-text>
            </n-space>
            <n-space :size="8">
              <n-switch v-model:value="store.previewMode" size="small">
                <template #checked>预览</template>
                <template #unchecked>源码</template>
              </n-switch>
              <n-tag v-if="dirty" size="small" type="warning" :bordered="false">修改未保存</n-tag>
              <n-button size="small" type="primary" :disabled="!current || !dirty" :loading="busy" @click="save">保存</n-button>
              <n-button size="small" :disabled="!current" @click="redeliver">重新投递</n-button>
              <n-button size="small" type="error" ghost :disabled="!current" @click="remove">删除</n-button>
            </n-space>
          </n-space>
        </template>

        <n-space vertical :size="12">
          <n-space :size="10" align="center" :wrap="true">
            <n-text depth="2" style="font-size: 13px">学科</n-text>
            <n-select
              v-model:value="moveSubject"
              :options="subjectOptions"
              :disabled="!current"
              size="small"
              style="width: 150px"
            />
            <n-checkbox v-model:checked="allowCreate" :disabled="!current">允许新建</n-checkbox>
            <n-input
              v-if="allowCreate"
              v-model:value="newSubject"
              placeholder="新建学科名（≤8 字）"
              size="small"
              style="width: 180px"
            />
            <n-button size="small" :disabled="!current" @click="recategorize">改学科</n-button>
          </n-space>

          <n-input
            v-if="!store.previewMode"
            v-model:value="store.editorBody"
            type="textarea"
            :autosize="{ minRows: 20 }"
            placeholder="选择左侧一篇笔记开始编辑"
            style="font-family: Consolas, monospace; font-size: 12.5px"
          />
          <div v-else class="md-preview" v-html="previewHtml" style="min-height: 380px; border: 1px solid #eee; border-radius: 6px; padding: 10px" />
        </n-space>
      </n-card>
    </n-gi>
  </n-grid>
</template>
