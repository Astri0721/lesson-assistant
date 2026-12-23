<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NModal, useDialog, useMessage } from 'naive-ui'
import * as api from '@/api'
import { useListDetail } from '@/composables/useListDetail'
import { useAppStore } from '@/stores/app'
import type {
  StudyDetail,
  StudyImportResult,
  StudyMeta,
  StudyQuiz,
  StudyQuizState,
  StudyResult,
  StudyStatus,
} from '@/types'
import { formatDateTime, formatRelative } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'

const store = useAppStore()
const message = useMessage()
const dialog = useDialog()

const importSubject = ref(localStorage.getItem('lesson.study.subject') || '未分类')
const importing = ref(false)
const dragging = ref(false)
let dragDepth = 0

const subjectFilter = ref('all')
const statusFilter = ref<'all' | StudyStatus>('all')
const search = ref('')

const detail = ref<StudyDetail | null>(null)
const loadingDetail = ref(false)
const retrying = ref('')
const quizBusy = ref(false)
const quizIndex = ref(0)
const quizMode = ref<'all' | 'wrong'>('all')
const wrongQueue = ref<string[]>([])

const items = computed<StudyMeta[]>(() => store.studyItems)
const selectedId = computed({
  get: () => store.studySelectedId,
  set: (value: string) => {
    store.studySelectedId = value
  },
})

const { showingDetail, listPane, backButton, showList, showDetail } =
  useListDetail(selectedId, !!selectedId.value)

const subjectNames = computed(() => {
  const names = new Set<string>()
  for (const item of items.value) if (item.subject) names.add(item.subject)
  for (const subject of store.subjects) if (subject.subject) names.add(subject.subject)
  return [...names]
})

const subjectOptions = computed(() => {
  const names = subjectNames.value.slice()
  if (!names.includes('未分类')) names.push('未分类')
  return names.map((name) => ({ label: name, value: name }))
})

const subjectFilterOptions = computed(() => [
  { label: '全部学科', value: 'all' },
  ...subjectNames.value.map((name) => ({ label: name, value: name })),
])

const statusCounts = computed(() => ({
  all: items.value.length,
  processing: items.value.filter((item) => item.status === 'processing').length,
  done: items.value.filter((item) => item.status === 'done').length,
  error: items.value.filter((item) => item.status === 'error').length,
}))

const statusFilters: Array<{ key: 'all' | StudyStatus; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'processing', label: '处理中' },
  { key: 'done', label: '完成' },
  { key: 'error', label: '失败' },
]

const filteredItems = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return items.value.filter((item) => {
    if (statusFilter.value !== 'all' && item.status !== statusFilter.value) return false
    if (subjectFilter.value !== 'all' && item.subject !== subjectFilter.value) return false
    if (!keyword) return true
    return `${item.title} ${item.fileName} ${item.subject}`.toLowerCase().includes(keyword)
  })
})

const selectedMeta = computed(() => items.value.find((item) => item.id === selectedId.value) ?? null)
const activeDetail = computed(() => (detail.value?.meta.id === selectedId.value ? detail.value : null))
const pluginOnline = computed(() => Boolean(store.study?.pluginOnline))
const pluginMissing = computed(() => {
  const plugin = store.snapshot?.dsh?.plugins?.find((row) => row.key === 'study-notes')
  return Boolean(plugin && !plugin.installed)
})

const quiz = computed<StudyQuiz | null>(() => activeDetail.value?.quiz ?? null)
const quizState = computed<StudyQuizState | null>(() => activeDetail.value?.quizState ?? null)
const quizQuestions = computed(() => quiz.value?.questions ?? [])
const quizAnswers = computed(() => quizState.value?.answers ?? {})
const quizAnsweredCount = computed(() => quizQuestions.value.filter((question) => quizAnswers.value[question.id]).length)
const quizCorrectCount = computed(
  () => quizQuestions.value.filter((question) => quizAnswers.value[question.id]?.correct).length,
)
const quizWrongCount = computed(
  () => quizQuestions.value.filter((question) => quizAnswers.value[question.id] && !quizAnswers.value[question.id]?.correct).length,
)
const quizWrongIds = computed(() =>
  quizQuestions.value
    .filter((question) => {
      const answer = quizAnswers.value[question.id]
      return answer && !answer.correct
    })
    .map((question) => question.id),
)
const quizGenerating = computed(() => selectedMeta.value?.quizStatus === 'processing')
const practiceQuestions = computed(() => {
  if (!quiz.value) return []
  if (quizMode.value === 'wrong') return quiz.value.questions.filter((question) => wrongQueue.value.includes(question.id))
  return quiz.value.questions
})
const currentQuestion = computed(() => {
  const list = practiceQuestions.value
  if (!list.length) return null
  return list[Math.min(quizIndex.value, list.length - 1)] ?? null
})
const currentAnswer = computed(() => {
  const question = currentQuestion.value
  return question ? quizAnswers.value[question.id] ?? null : null
})

function kindLabel(kind: string): string {
  const map: Record<string, string> = { image: '图片', pdf: 'PDF', pptx: 'PPT', docx: 'Word', text: '文本' }
  return map[kind] ?? kind
}

function statusLabel(status: StudyStatus): string {
  const map: Record<StudyStatus, string> = { processing: '处理中', done: '完成', error: '失败' }
  return map[status] ?? status
}

function statusTone(status: StudyStatus): string {
  if (status === 'done') return 'tone-ok'
  if (status === 'error') return 'tone-err'
  return 'tone-warn'
}

function progressStatus(status: StudyStatus): 'success' | 'warning' | 'error' {
  if (status === 'done') return 'success'
  if (status === 'error') return 'error'
  return 'warning'
}

function selectItem(id: string) {
  selectedId.value = id
  showDetail()
}

async function loadDetail(id: string) {
  if (!id) {
    detail.value = null
    return
  }
  loadingDetail.value = true
  try {
    const result = await api.getStudyDetail(id)
    if (result.ok && result.detail) {
      if (selectedId.value === id) detail.value = result.detail
    } else if (selectedId.value === id) {
      detail.value = null
    }
  } catch {
    if (selectedId.value === id) detail.value = null
  } finally {
    loadingDetail.value = false
  }
}

watch(
  () => items.value.map((item) => item.id).join(','),
  () => {
    if (!items.value.length) {
      selectedId.value = ''
      detail.value = null
      return
    }
    if (!items.value.some((item) => item.id === selectedId.value)) selectedId.value = items.value[0]!.id
  },
  { immediate: true },
)

function resetQuizView() {
  quizMode.value = 'all'
  wrongQueue.value = []
  quizIndex.value = 0
  quizBusy.value = false
}

watch(
  selectedId,
  (id) => {
    resetQuizView()
    void loadDetail(id)
  },
  { immediate: true },
)

watch(
  () => {
    const meta = selectedMeta.value
    return meta
      ? `${meta.updatedAt}:${meta.resultUpdatedAt ?? ''}:${meta.status}:${meta.quizStatus ?? ''}:${meta.quizUpdatedAt ?? ''}:${meta.quizCount ?? ''}`
      : ''
  },
  () => {
    if (selectedId.value) void loadDetail(selectedId.value)
  },
)

watch(() => quiz.value?.generatedAt, (version) => {
  if (!version) return
  const saved = store.practicePosition(selectedId.value, version)
  wrongQueue.value = saved?.wrong.slice() ?? []
  quizMode.value = wrongQueue.value.length ? 'wrong' : 'all'
  quizIndex.value = Math.min(saved?.index ?? 0, Math.max(0, practiceQuestions.value.length - 1))
}, { immediate: true })

watch([quizIndex, quizMode, wrongQueue], () => {
  if (!quiz.value || !selectedId.value) return
  store.practice[selectedId.value] = {
    generatedAt: quiz.value.generatedAt,
    index: quizIndex.value,
    wrong: quizMode.value === 'wrong' ? wrongQueue.value.slice() : [],
  }
}, { flush: 'post' })

watch(importSubject, (value) => localStorage.setItem('lesson.study.subject', value || '未分类'))

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function pickFirstImported(results: Array<{ ok: boolean; imported: number; items?: StudyMeta[]; errors?: string[] }>) {
  const first = results.flatMap((row) => row.items ?? [])[0]
  if (first) selectItem(first.id)
  const errors = results.flatMap((row) => row.errors ?? [])
  if (errors.length) message.warning(errors[0]!)
  const imported = results.reduce((sum, row) => sum + (row.imported || 0), 0)
  if (imported > 0) message.success(`已导入 ${imported} 份资料，正在解析…`)
}

async function importFiles(files: string[]) {
  if (!files.length || importing.value) return
  importing.value = true
  try {
    const result = await api.importStudyFiles(files, importSubject.value || '未分类')
    await store.refresh()
    pickFirstImported([result])
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    importing.value = false
  }
}

async function importImages(images: File[]) {
  if (!images.length || importing.value) return
  importing.value = true
  try {
    const results: StudyImportResult[] = []
    for (const image of images) {
      const dataUrl = await fileToDataUrl(image)
      results.push(await api.importStudyImage(dataUrl, importSubject.value || '未分类'))
    }
    await store.refresh()
    pickFirstImported(results)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    importing.value = false
  }
}

async function pickFiles() {
  if (importing.value) return
  try {
    const result = await api.pickStudyFiles()
    if (!result.ok || result.files.length === 0) return
    await importFiles(result.files)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

function onDragEnter(event: DragEvent) {
  if (!event.dataTransfer?.types?.includes('Files')) return
  event.preventDefault()
  dragDepth += 1
  dragging.value = true
}

function onDragOver(event: DragEvent) {
  if (!event.dataTransfer?.types?.includes('Files')) return
  event.preventDefault()
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragging.value = false
}

async function onDrop(event: DragEvent) {
  event.preventDefault()
  dragDepth = 0
  dragging.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length) return
  const paths: string[] = []
  const images: File[] = []
  for (const file of files) {
    let path = ''
    try {
      path = api.getPathForFile(file)
    } catch {
      path = ''
    }
    if (path) paths.push(path)
    else if (file.type.startsWith('image/')) images.push(file)
  }
  if (paths.length) await importFiles(paths)
  if (images.length) await importImages(images)
  if (!paths.length && !images.length) message.warning('没有识别到可导入的本地文件或图片')
}

async function onPaste(event: ClipboardEvent) {
  if (store.activeTab !== 'study' || importing.value) return
  const clipboard = event.clipboardData
  if (!clipboard) return
  const images: File[] = []
  for (const item of Array.from(clipboard.items ?? [])) {
    if (!item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (file) images.push(file)
  }
  if (!images.length) return
  event.preventDefault()
  await importImages(images)
}

async function retry(id: string) {
  if (retrying.value) return
  retrying.value = id
  try {
    const result = await api.retryStudy(id)
    if (!result.ok) {
      message.error(result.message ?? '重试失败')
      return
    }
    message.success('已重新排队，马上开始处理')
    await store.refresh()
    await loadDetail(id)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    retrying.value = ''
  }
}

function openSettings() {
  store.activeTab = 'settings'
}

async function generateQuiz() {
  const id = selectedId.value
  if (!id || quizBusy.value) return
  quizBusy.value = true
  try {
    const result = await api.generateStudyQuiz(id)
    if (!result.ok) {
      message.error(result.message ?? '出题失败')
      return
    }
    resetQuizView()
    message.success(result.message ?? '已提交出题任务')
    await store.refresh()
    await loadDetail(id)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    quizBusy.value = false
  }
}

function requestGenerateQuiz() {
  if (quiz.value || quizAnsweredCount.value > 0) {
    dialog.warning({
      title: '重新出题',
      content: '会清空当前题目和练习记录，让 AI 重新根据重点出题。',
      positiveText: '重新出题',
      negativeText: '取消',
      onPositiveClick: () => void generateQuiz(),
    })
  } else {
    void generateQuiz()
  }
}

async function answerCurrent(choice: number) {
  const question = currentQuestion.value
  const id = selectedId.value
  if (!question || !id || currentAnswer.value || quizBusy.value) return
  quizBusy.value = true
  try {
    const result = await api.answerStudyQuiz(id, question.id, choice)
    if (!result.ok) {
      message.error(result.message ?? '提交答案失败')
      return
    }
    if (detail.value && detail.value.meta.id === id) {
      detail.value = {
        ...detail.value,
        quizState: result.state ?? detail.value.quizState,
        meta: result.meta ?? detail.value.meta,
      }
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    quizBusy.value = false
  }
}

const reference = ref<{ label: string; text: string } | null>(null)
async function reviewPoint() {
  const id = selectedId.value
  const question = currentQuestion.value
  if (!question) return
  try {
    const result = await window.lessonApi.studyReference(id, question.id)
    if (id === selectedId.value && question.id === currentQuestion.value?.id) reference.value = result
  } catch (e) { message.error(String(e)) }
}

function optionClass(index: number): Record<string, boolean> {
  const question = currentQuestion.value
  const answer = currentAnswer.value
  if (!question || !answer) return {}
  return {
    selected: answer.choice === index,
    correct: question.answer === index,
    wrong: answer.choice === index && !answer.correct,
    dim: answer.choice !== index && question.answer !== index,
  }
}

function startWrongPractice() {
  if (!quizWrongIds.value.length) return
  quizMode.value = 'wrong'
  wrongQueue.value = quizWrongIds.value.slice()
  quizIndex.value = 0
}

function startAllPractice() {
  quizMode.value = 'all'
  wrongQueue.value = []
  quizIndex.value = 0
}

async function doResetQuiz() {
  const id = selectedId.value
  if (!id || quizBusy.value) return
  quizBusy.value = true
  try {
    const result = await api.resetStudyQuiz(id)
    if (!result.ok) {
      message.error(result.message ?? '清空失败')
      return
    }
    resetQuizView()
    message.success('练习记录已清空')
    await store.refresh()
    await loadDetail(id)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    quizBusy.value = false
  }
}

function confirmResetQuiz() {
  dialog.warning({
    title: '清空练习记录',
    content: '会清空已作答和错题记录，题目本身保留。',
    positiveText: '清空',
    negativeText: '取消',
    onPositiveClick: () => void doResetQuiz(),
  })
}

function teacherCount(result: StudyResult): number {
  return result.keyPoints.filter((point) => point.origin === 'teacher').length
}

onMounted(() => window.addEventListener('paste', onPaste))
onBeforeUnmount(() => window.removeEventListener('paste', onPaste))
</script>

<template>
  <div class="study-view" @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <div v-if="dragging" class="drop-overlay">
      <div class="drop-card">
        <AppIcon name="upload" :size="30" />
        <strong>松开即可导入</strong>
        <span>支持 PDF、PPT、Word、图片、TXT / MD</span>
      </div>
    </div>

    <section class="panel study-top">
      <div class="study-top-copy">
        <div class="kicker"><AppIcon name="study" :size="14" /> 复习资料</div>
        <h3>把老师给的资料，整理成带重点的复习笔记</h3>
        <p>支持 PDF、PPT、Word、图片和文本；也可以把文件拖进窗口，或直接 Ctrl+V 粘贴截图。</p>
      </div>
      <div class="study-top-actions">
        <span class="status-badge" :class="pluginOnline ? 'tone-ok' : 'tone-muted'" :title="pluginOnline ? 'DSH 复习资料插件正在运行' : '需要启动 DSH 并启用复习资料插件，AI 才能整理资料'">
          {{ pluginOnline ? 'AI 插件在线' : 'AI 插件离线' }}
        </span>
        <n-select
          v-model:value="importSubject"
          :options="subjectOptions"
          size="small"
          filterable
          tag
          placeholder="导入到学科"
          style="width: 150px"
        />
        <n-button type="primary" size="small" :loading="importing" @click="pickFiles">
          <template #icon><AppIcon name="upload" :size="15" /></template>
          导入资料
        </n-button>
      </div>
    </section>

    <section v-if="pluginMissing || (store.studyItems.length > 0 && !pluginOnline)" class="notice warn study-hint">
      <AppIcon name="alert" :size="16" />
      <div>
        <template v-if="pluginMissing">复习资料插件还没有安装，导入的资料会停在“等待 AI 整理”。</template>
        <template v-else>现在没有检测到复习资料插件的心跳。AI 整理需要 DSH 正在运行并启用插件。</template>
        <button class="text-button" @click="openSettings">去设置里检查</button>
      </div>
    </section>

    <div class="study-layout" :class="{ viewing: showingDetail && selectedMeta }">
      <section ref="listPane" class="panel list-panel">
        <div class="panel-head compact">
          <div>
            <h3>资料列表</h3>
            <p>共 {{ items.length }} 份，按学科、状态筛选</p>
          </div>
        </div>

        <div class="list-filters">
          <n-select v-model:value="subjectFilter" :options="subjectFilterOptions" size="small" />
          <n-input v-model:value="search" size="small" clearable placeholder="搜索标题、文件名">
            <template #prefix><AppIcon name="search" :size="14" /></template>
          </n-input>
        </div>

        <div class="segmented status-tabs">
          <button
            v-for="row in statusFilters"
            :key="row.key"
            :class="{ active: statusFilter === row.key }"
            @click="statusFilter = row.key"
          >
            {{ row.label }} {{ statusCounts[row.key] }}
          </button>
        </div>

        <div v-if="filteredItems.length" class="study-list">
          <button
            v-for="item in filteredItems"
            :key="item.id"
            class="study-item"
            :class="{ active: item.id === selectedId }"
            @click="selectItem(item.id)"
          >
            <div class="item-head">
              <span class="item-title">{{ item.title }}</span>
              <span class="status-badge" :class="statusTone(item.status)">{{ statusLabel(item.status) }}</span>
            </div>
            <div class="item-meta">
              <span class="subject-tag small">{{ item.subject }}</span>
              <span>{{ kindLabel(item.kind) }}</span>
              <span>{{ formatRelative(item.createdAt) }}</span>
            </div>
            <div v-if="item.status === 'processing'" class="item-progress">
              <n-progress
                type="line"
                :percentage="Math.max(0, Math.min(100, item.progress || 0))"
                :show-indicator="false"
                :height="5"
                :border-radius="3"
                :status="progressStatus(item.status)"
              />
              <span>{{ item.progress || 0 }}%</span>
            </div>
            <div v-else-if="item.status === 'error'" class="item-error">{{ item.error || '处理失败，可以重试' }}</div>
            <div v-else-if="item.counts" class="item-counts">
              重点 {{ item.counts.keyPoints }} · 老师标注 {{ item.counts.teacherPoints }} · 公式 {{ item.counts.formulas }}
            </div>
          </button>
        </div>
        <div v-else class="empty-inline compact">
          <AppIcon name="study" :size="28" />
          <p v-if="items.length">没有符合筛选条件的资料。</p>
          <template v-else>
            <h3>还没有复习资料</h3>
            <p>点右上角“导入资料”，或者直接把文件拖进来；也可以复制一张截图后按 Ctrl+V。</p>
          </template>
        </div>
      </section>

      <section class="panel detail-panel">
        <button ref="backButton" class="text-button back-list" @click="showList">返回资料列表</button>
        <template v-if="selectedMeta">
          <div class="detail-head">
            <div class="detail-title">
              <div class="detail-title-row">
                <h3>{{ selectedMeta.title }}</h3>
                <span class="status-badge" :class="statusTone(selectedMeta.status)">{{ statusLabel(selectedMeta.status) }}</span>
              </div>
              <div class="detail-meta">
                <span class="subject-tag small">{{ selectedMeta.subject }}</span>
                <span>{{ kindLabel(selectedMeta.kind) }}</span>
                <span>{{ selectedMeta.fileName }}</span>
                <span>导入于 {{ formatDateTime(selectedMeta.createdAt) }}</span>
              </div>
            </div>
            <div class="detail-actions">
              <n-button v-if="selectedMeta.status === 'error'" size="small" :loading="retrying === selectedMeta.id" @click="retry(selectedMeta.id)">
                <template #icon><AppIcon name="refresh" :size="14" /></template>
                重试
              </n-button>
              <n-button
                v-if="selectedMeta.status === 'done'"
                size="small"
                type="primary"
                ghost
                :loading="quizBusy || quizGenerating"
                @click="requestGenerateQuiz"
              >
                <template #icon><AppIcon name="target" :size="14" /></template>
                {{ quiz ? '重新出题' : '给重点出题' }}
              </n-button>
            </div>
          </div>

          <div v-if="selectedMeta.warnings?.length" class="notice warn detail-notice">
            <AppIcon name="alert" :size="15" />
            <div>
              <strong>解析提醒</strong>
              <ul class="warning-list">
                <li v-for="(warning, index) in selectedMeta.warnings.slice(0, 6)" :key="index">{{ warning }}</li>
              </ul>
            </div>
          </div>

          <template v-if="selectedMeta.status === 'processing'">
            <div class="processing-box">
              <div class="processing-head">
                <AppIcon name="sparkles" :size="18" />
                <div>
                  <strong>{{ selectedMeta.stage || '正在处理资料…' }}</strong>
                  <p>
                    <template v-if="!pluginOnline">当前没有检测到 AI 插件心跳：请确认 DSH 已启动，以及设置里已经安装复习资料插件。</template>
                    <template v-else>资料解析和 AI 整理可能各需要几秒到一两分钟，完成后会自动出现在这里。</template>
                  </p>
                </div>
                <span class="processing-percent">{{ selectedMeta.progress || 0 }}%</span>
              </div>
              <n-progress
                type="line"
                :percentage="Math.max(0, Math.min(100, selectedMeta.progress || 0))"
                :show-indicator="false"
                :height="8"
                :border-radius="5"
                :status="progressStatus(selectedMeta.status)"
              />
            </div>
            <div v-if="activeDetail?.document" class="parse-info">
              已读取 {{ activeDetail.document.textChars }} 字 / {{ activeDetail.document.blocks }} 个内容块 / {{ activeDetail.document.images }} 张图片
            </div>
          </template>

          <template v-else-if="selectedMeta.status === 'error'">
            <div class="notice error detail-notice">
              <AppIcon name="alert" :size="16" />
              <div>
                <strong>处理没有完成</strong>
                <p>{{ selectedMeta.error || '资料处理失败，请重试。' }}</p>
                <button class="text-button" @click="retry(selectedMeta.id)">重新处理这份资料</button>
              </div>
            </div>
          </template>

          <template v-else>
            <div v-if="loadingDetail && !activeDetail?.result" class="empty-inline compact">
              <n-spin size="small" />
              <p>正在读取整理结果…</p>
            </div>
            <div v-else-if="activeDetail?.result" class="result">
              <section v-if="quiz" class="result-section quiz-section">
                <div class="section-head">
                  <h4>练习题</h4>
                  <span class="section-count">
                    共 {{ quizQuestions.length }} 题 · 已答 {{ quizAnsweredCount }} · 答对 {{ quizCorrectCount }} · 错题 {{ quizWrongCount }}
                  </span>
                </div>
                <div class="quiz-toolbar">
                  <div class="quiz-modes">
                    <button class="text-button" :class="{ active: quizMode === 'all' }" @click="startAllPractice">全部题目</button>
                    <button
                      v-if="quizWrongIds.length"
                      class="text-button"
                      :class="{ active: quizMode === 'wrong' }"
                      @click="startWrongPractice"
                    >
                      只练错题 · {{ quizWrongIds.length }}
                    </button>
                  </div>
                  <button v-if="quizAnsweredCount > 0" class="text-button" @click="confirmResetQuiz">清空记录</button>
                </div>
                <article v-if="currentQuestion" class="quiz-card">
                  <div class="quiz-card-head">
                    <span class="origin-badge ai">
                      第 {{ Math.min(quizIndex + 1, practiceQuestions.length) }} / {{ practiceQuestions.length }} 题
                    </span>
                    <span v-if="currentQuestion.point" class="quiz-point">对应重点：{{ currentQuestion.point }}</span>
                  </div>
                  <p class="quiz-stem">{{ currentQuestion.stem }}</p>
                  <div class="quiz-options">
                    <button
                      v-for="(option, idx) in currentQuestion.options"
                      :key="idx"
                      class="quiz-option"
                      :class="optionClass(idx)"
                      :disabled="Boolean(currentAnswer) || quizBusy"
                      @click="answerCurrent(idx)"
                    >
                      <span class="quiz-letter">{{ String.fromCharCode(65 + idx) }}</span>
                      <span class="quiz-option-text">{{ option }}</span>
                    </button>
                  </div>
                  <div v-if="currentAnswer" class="quiz-feedback" :class="{ wrong: !currentAnswer.correct }">
                    <div class="quiz-feedback-head">
                      <strong>{{ currentAnswer.correct ? '回答正确' : '回答错误' }}</strong>
                      <span>正确答案：{{ String.fromCharCode(65 + currentQuestion.answer) }}</span>
                    </div>
                    <button class="text-button" @click="reviewPoint">回看重点与原文</button>
                    <NModal preset="card" :show="!!reference" :title="reference?.label" style="width:min(660px,90vw)"
                      @update:show="show => { if (!show) reference = null }">
                      <div style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:60vh;overflow:auto" tabindex="0">{{ reference?.text }}</div>
                      <button class="text-button" @click="reference = null">返回当前题</button>
                    </NModal>
                    <p v-if="currentQuestion.explanation">{{ currentQuestion.explanation }}</p>
                  </div>
                  <div class="quiz-nav">
                    <button class="text-button" :disabled="quizIndex <= 0" @click="quizIndex -= 1">← 上一题</button>
                    <button
                      class="text-button"
                      :disabled="quizIndex >= practiceQuestions.length - 1"
                      @click="quizIndex += 1"
                    >
                      下一题 →
                    </button>
                  </div>
                </article>
                <div v-else class="quiet quiz-finished">
                  <template v-if="quizMode === 'wrong'">这些错题已经练完了，切回“全部题目”可以继续练整套题。</template>
                  <template v-else>这份资料还没有题目。</template>
                </div>
              </section>
              <section v-else-if="quizGenerating" class="result-section quiz-section">
                <div class="notice quiz-notice">
                  <AppIcon name="sparkles" :size="16" />
                  <div>
                    <strong>AI 正在根据重点出题…</strong>
                    <p>通常需要几秒到半分钟，完成后会自动出现在这里，也可以先去做别的事。</p>
                  </div>
                </div>
              </section>
              <section v-else-if="selectedMeta.quizStatus === 'error'" class="result-section quiz-section">
                <div class="notice error quiz-notice">
                  <AppIcon name="alert" :size="16" />
                  <div>
                    <strong>出题没有完成</strong>
                    <p>{{ selectedMeta.quizError || 'AI 出题失败，请重试。' }}</p>
                    <button class="text-button" @click="requestGenerateQuiz">重新出题</button>
                  </div>
                </div>
              </section>

              <section v-if="activeDetail.result.summary" class="result-section">
                <div class="section-head">
                  <h4>资料摘要</h4>
                </div>
                <p class="summary-text">{{ activeDetail.result.summary }}</p>
              </section>

              <section class="result-section">
                <div class="section-head">
                  <h4>重点清单</h4>
                  <span class="section-count">
                    {{ activeDetail.result.keyPoints.length }} 条 · 老师标注 {{ teacherCount(activeDetail.result) }} 条
                  </span>
                </div>
                <div v-if="activeDetail.result.keyPoints.length" class="point-list">
                  <article v-for="(point, index) in activeDetail.result.keyPoints" :key="index" class="point-card">
                    <div class="point-head">
                      <span class="origin-badge" :class="point.origin === 'teacher' ? 'teacher' : 'ai'">
                        {{ point.origin === 'teacher' ? '老师标注' : 'AI 判断' }}
                      </span>
                      <span class="source-text"><AppIcon name="folder" :size="12" /> {{ point.source }}</span>
                    </div>
                    <p class="point-text">{{ point.text }}</p>
                    <p v-if="point.note" class="point-note">{{ point.note }}</p>
                  </article>
                </div>
                <p v-else class="quiet">这份资料里没有提炼出重点条目。</p>
              </section>

              <section v-if="activeDetail.result.formulas.length" class="result-section">
                <div class="section-head">
                  <h4>公式</h4>
                  <span class="section-count">{{ activeDetail.result.formulas.length }} 条</span>
                </div>
                <div class="point-list">
                  <article v-for="(formula, index) in activeDetail.result.formulas" :key="index" class="point-card">
                    <div class="point-head">
                      <strong class="formula-name">{{ formula.name }}</strong>
                      <span class="source-text"><AppIcon name="folder" :size="12" /> {{ formula.source }}</span>
                    </div>
                    <p class="formula-text">{{ formula.expression }}</p>
                    <p v-if="formula.note" class="point-note">{{ formula.note }}</p>
                  </article>
                </div>
              </section>

              <section v-if="activeDetail.result.terms.length" class="result-section">
                <div class="section-head">
                  <h4>术语</h4>
                  <span class="section-count">{{ activeDetail.result.terms.length }} 条</span>
                </div>
                <div class="point-list">
                  <article v-for="(term, index) in activeDetail.result.terms" :key="index" class="point-card">
                    <div class="point-head">
                      <strong class="term-name">{{ term.term }}</strong>
                      <span class="source-text"><AppIcon name="folder" :size="12" /> {{ term.source }}</span>
                    </div>
                    <p class="point-text">{{ term.definition }}</p>
                    <p v-if="term.note" class="point-note">{{ term.note }}</p>
                  </article>
                </div>
              </section>

              <section v-if="activeDetail.result.pitfalls.length" class="result-section">
                <div class="section-head">
                  <h4>易错点</h4>
                  <span class="section-count">{{ activeDetail.result.pitfalls.length }} 条</span>
                </div>
                <div class="point-list">
                  <article v-for="(pitfall, index) in activeDetail.result.pitfalls" :key="index" class="point-card pitfall">
                    <div class="point-head">
                      <span class="origin-badge pitfall-badge">注意</span>
                      <span class="source-text"><AppIcon name="folder" :size="12" /> {{ pitfall.source }}</span>
                    </div>
                    <p class="point-text">{{ pitfall.text }}</p>
                    <p v-if="pitfall.note" class="point-note">{{ pitfall.note }}</p>
                  </article>
                </div>
              </section>

              <div class="result-foot">
                <span v-if="activeDetail.result.model">整理模型：{{ activeDetail.result.model }}</span>
                <span>整理时间：{{ formatDateTime(activeDetail.result.generatedAt) }}</span>
              </div>
            </div>
            <div v-else class="empty-inline compact">
              <AppIcon name="note" :size="26" />
              <p>暂时没有读到整理结果，稍等一下或刷新页面。</p>
            </div>
          </template>
        </template>

        <div v-else class="empty-inline detail-empty">
          <AppIcon name="study" :size="34" />
          <h3>选择一份资料查看重点</h3>
          <p>导入后，左边会列出所有资料。选中哪一份，右边就会显示摘要、老师重点、公式、术语和易错点。</p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.study-view {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
}

.study-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px var(--panel-pad);
}

.study-top-copy h3 {
  margin: 6px 0 0;
  font: 600 17px/1.4 var(--font-display);
  color: var(--ink);
}

.study-top-copy p {
  margin: 5px 0 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}

.study-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
  flex-shrink: 0;
}

.study-hint {
  align-items: flex-start;
}

.study-hint div {
  flex: 1;
}

.study-hint .text-button {
  margin-left: 8px;
}

.study-layout {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: var(--stack-gap);
  align-items: start;
}

.list-panel {
  display: flex;
  flex-direction: column;
  padding: 13px;
  max-height: calc(100vh - 190px);
  position: sticky;
  top: 0;
}

.list-filters {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 10px;
}

.status-tabs {
  align-self: flex-start;
  margin-bottom: 10px;
  flex-wrap: wrap;
}

.status-tabs button {
  padding: 4px 8px;
  font-size: 11px;
}

.study-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  margin: 0 -4px;
  padding: 2px 4px 2px;
}

.study-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface-2);
  text-align: left;
  transition: border-color 160ms ease, background 160ms ease, box-shadow 160ms ease;
}

.study-item:hover {
  border-color: var(--line-strong);
  background: var(--surface);
}

.study-item.active {
  border-color: var(--brand);
  background: var(--brand-soft);
  box-shadow: inset 2px 0 0 var(--brand);
}

.item-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.item-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--muted);
}

.item-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--muted);
}

.item-progress :deep(.n-progress) {
  flex: 1;
}

.item-error {
  font-size: 11px;
  line-height: 1.45;
  color: var(--err);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.item-counts {
  font-size: 10.5px;
  color: var(--muted);
}

.detail-panel {
  min-height: 360px;
  padding: var(--panel-pad);
}

.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 16px;
}

.detail-title {
  min-width: 0;
}

.detail-title-row {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.detail-title h3 {
  margin: 0;
  font: 600 17px/1.35 var(--font-display);
  color: var(--ink);
  word-break: break-word;
}

.detail-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--muted);
}

.detail-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.detail-notice {
  margin-bottom: 14px;
}

.detail-notice p {
  margin: 4px 0 0;
}

.detail-notice .text-button {
  margin-top: 6px;
}

.warning-list {
  margin: 5px 0 0;
  padding-left: 18px;
}

.processing-box {
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface-2);
}

.processing-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
  color: var(--brand);
}

.processing-head > div {
  flex: 1;
  min-width: 0;
}

.processing-head strong {
  display: block;
  font-size: 13.5px;
  color: var(--ink);
}

.processing-head p {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}

.processing-percent {
  font-size: 13px;
  font-weight: 600;
  color: var(--brand-strong);
}

.parse-info {
  margin-top: 10px;
  font-size: 11.5px;
  color: var(--muted);
}

.result {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.result-section {
  min-width: 0;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.section-head h4 {
  margin: 0;
  font: 600 14px/1.4 var(--font-display);
  color: var(--ink);
}

.section-count {
  font-size: 11.5px;
  color: var(--muted);
}

.summary-text {
  margin: 0;
  padding: 12px 14px;
  border-radius: 2px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  font-size: 13px;
  line-height: 1.75;
  color: var(--ink-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.point-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.point-card {
  padding: 10px 12px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--surface);
}

.point-card.pitfall {
  border-color: color-mix(in srgb, var(--warn) 28%, var(--line));
  background: color-mix(in srgb, var(--warn-soft) 48%, var(--surface));
}

.point-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
}

.origin-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 2px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}

.origin-badge.teacher {
  color: var(--accent);
  background: var(--accent-soft);
}

.origin-badge.ai {
  color: var(--info);
  background: var(--info-soft);
}

.origin-badge.pitfall-badge {
  color: var(--warn);
  background: var(--warn-soft);
}

.source-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--muted);
  text-align: right;
  word-break: break-word;
}

.point-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--ink-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.point-note {
  margin: 5px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--muted);
}

.formula-name,
.term-name {
  font-size: 13px;
  color: var(--ink);
}

.formula-text {
  margin: 0;
  padding: 8px 10px;
  border-radius: 2px;
  background: var(--console-bg);
  color: var(--console-ink);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.quiz-section {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface-2);
}

.quiz-notice {
  align-items: flex-start;
}

.quiz-notice strong {
  display: block;
  color: var(--ink);
}

.quiz-notice p {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}

.quiz-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.quiz-modes {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.quiz-toolbar .text-button.active {
  color: var(--brand-strong);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.quiz-card {
  padding: 13px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface);
}

.quiz-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.quiz-point {
  font-size: 11px;
  color: var(--muted);
}

.quiz-stem {
  margin: 0 0 12px;
  font-size: 14px;
  line-height: 1.65;
  color: var(--ink);
  font-weight: 600;
}

.quiz-options {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.quiz-option {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface);
  color: var(--ink-2);
  text-align: left;
  font-size: 13px;
  line-height: 1.5;
  transition: border-color 140ms ease, background 140ms ease;
}

.quiz-option:hover:not(:disabled) {
  border-color: var(--brand);
  background: var(--brand-soft);
}

.quiz-option:disabled {
  cursor: default;
}

.quiz-option.selected {
  border-color: var(--brand);
  background: var(--brand-soft);
}

.quiz-option.correct {
  border-color: var(--ok);
  background: var(--ok-soft);
  color: var(--ink);
}

.quiz-option.wrong {
  border-color: var(--err);
  background: var(--err-soft);
  color: var(--ink);
}

.quiz-option.dim {
  opacity: 0.55;
}

.quiz-letter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border: 1px solid currentColor;
  border-radius: 2px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
}

.quiz-option-text {
  min-width: 0;
  word-break: break-word;
}

.quiz-feedback {
  margin-top: 11px;
  padding: 9px 10px;
  border-left: 2px solid var(--ok);
  border-radius: 2px;
  background: var(--ok-soft);
}

.quiz-feedback.wrong {
  border-left-color: var(--err);
  background: var(--err-soft);
}

.quiz-feedback-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--ink);
}

.quiz-feedback p {
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--ink-2);
  white-space: pre-wrap;
}

.quiz-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}

.quiz-nav .text-button:disabled {
  opacity: 0.35;
  cursor: default;
}

.quiz-finished {
  margin: 4px 0 0;
  padding: 14px;
  text-align: center;
  border: 1px dashed var(--line);
  border-radius: 2px;
}

.result-foot {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  font-size: 11px;
  color: var(--muted);
}

.detail-empty {
  min-height: 300px;
  padding: 44px 20px;
}

.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 30px;
  background: color-mix(in srgb, var(--bg) 82%, transparent);
  backdrop-filter: blur(4px);
}

.drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 30px 42px;
  border: 2px dashed var(--brand);
  border-radius: 2px;
  background: var(--surface);
  color: var(--brand-strong);
  box-shadow: var(--shadow);
}

.drop-card strong {
  font-size: 16px;
  color: var(--ink);
}

.drop-card span {
  font-size: 12px;
  color: var(--muted);
}

@media (max-width: 1080px) {
  .study-layout {
    grid-template-columns: 240px minmax(0, 1fr);
  }
  .study-top {
    flex-direction: column;
    align-items: flex-start;
  }
  .study-top-actions {
    justify-content: flex-start;
  }
}

@media (max-width: 860px) {
  .study-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .list-panel {
    position: static;
    max-height: 300px;
  }
}
.back-list { display: none; }
@media (max-width: 980px) {
  .study-layout { grid-template-columns: minmax(0, 1fr); }
  .study-layout.viewing .list-panel, .study-layout:not(.viewing) .detail-panel { display: none; }
  .study-layout .list-panel { position: static; max-height: max(320px, 65vh); }
  .back-list { display: block; margin-bottom: 10px; }
  .detail-head, .detail-actions, .quiz-toolbar, .quiz-nav { flex-wrap: wrap; gap: 8px; }
  .detail-title, .item-title, .detail-notice { overflow-wrap: anywhere; min-width: 0; }
}
</style>
