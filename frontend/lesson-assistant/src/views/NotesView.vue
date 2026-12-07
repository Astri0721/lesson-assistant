<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NPopconfirm, NTag, useDialog, useMessage } from 'naive-ui'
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
    width: 90,
    render: (row) =>
      h(
        NTag,
        { size: 'small', type: row.status === 'delivered' ? 'success' : row.status === 'failed' ? 'error' : 'default', bordered: false },
        { default: () => row.status },
      ),
  },
]

const current = computed(() => store.noteSummary(store.selectedId))
const previewHtml = computed(() => (store.previewMode ? mdToHtml(store.editorBody) : ''))

async function onSelect(row: NoteSummary) {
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
    await store.redeliverNote()
    message.success('已排入队列，引擎会逐集处理')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function recategorize() {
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
              <n-button size="small" type="primary" :disabled="!current" :loading="busy" @click="save">保存</n-button>
              <n-button size="small" :disabled="!current" @click="redeliver">重新投递</n-button>
              <n-popconfirm v-if="current" @positive-click="remove">
                <template #trigger>
                  <n-button size="small" type="error" ghost :disabled="!current">删除</n-button>
                </template>
                删除这篇笔记？
              </n-popconfirm>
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
