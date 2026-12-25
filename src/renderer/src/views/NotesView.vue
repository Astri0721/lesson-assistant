<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NModal, useDialog, useMessage } from 'naive-ui'
import { useListDetail } from '@/composables/useListDetail'
import { useAppStore } from '@/stores/app'
import type { NoteSummary } from '@/types'
import { formatDateTime, formatRelative } from '@/utils/format'
import { noteStatusInfo } from '@/utils/status'
import { mdToHtml } from '@/utils/md'
import AppIcon from '@/components/AppIcon.vue'

const store = useAppStore()
const { showingDetail, listPane, backButton, showList, showDetail } =
  useListDetail(computed(() => store.selectedId), !!store.selectedId)
watch(() => store.selectedId, id => { if (id) showDetail() })
const message = useMessage()
const dialog = useDialog()

const statusFilter = ref<'all' | 'pending' | 'delivered' | 'error'>('all')
const moveSubject = ref<string | null>(null)
const allowCreate = ref(false)
const newSubject = ref('')
const busy = ref(false)

const subjectFilter = computed<string | null>({
  get: () => store.noteSubjectFilter || null,
  set: (value) => {
    store.noteSubjectFilter = value ?? ''
  },
})

const subjectOptions = computed(() => store.subjects.map((subject) => ({ label: subject.subject, value: subject.subject })))

const statusOptions = [
  { value: 'all' as const, label: '全部' },
  { value: 'pending' as const, label: '待投递' },
  { value: 'delivered' as const, label: '已投递' },
  { value: 'error' as const, label: '异常' },
]

function statusBucket(note: NoteSummary): 'pending' | 'delivered' | 'error' | 'other' {
  if (note.queued || note.status === 'pending') return 'pending'
  if (note.status === 'delivered') return 'delivered'
  if (note.status === 'failed' || note.status === 'gaveup') return 'error'
  return 'other'
}

const filtered = computed(() => {
  const query = store.noteSearch.trim().toLowerCase()
  return [...store.notes]
    .filter((note) => {
      if (store.noteSubjectFilter && note.subject !== store.noteSubjectFilter) return false
      if (statusFilter.value !== 'all' && statusBucket(note) !== statusFilter.value) return false
      if (query) {
        const haystack = `${note.subject} ${note.title} ${note.status}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
    .sort(
      (a, b) =>
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
        (b.order ?? 0) - (a.order ?? 0) ||
        a.title.localeCompare(b.title),
    )
})

const current = computed(() => store.noteSummary(store.selectedId))
const previewHtml = computed(() => (store.previewMode ? mdToHtml(store.editorBody) : ''))
const dirty = computed(() => Boolean(current.value) && store.editorBody !== store.savedBody)
const liveChars = computed(() => (dirty.value ? store.editorBody.length : (current.value?.chars ?? 0)))

watch(
  () => current.value?.subject,
  (subject) => {
    if (subject) moveSubject.value = subject
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

function onKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return
  if (store.activeTab !== 'notes' || !current.value) return
  event.preventDefault()
  if (dirty.value && !busy.value) void save()
}

async function onSelect(row: NoteSummary) {
  try {
    if (row.id === store.selectedId) return showDetail()
    await store.selectNote(row.id)
  } catch (error) {
    message.error(String(error))
  }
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

const trashOpen = ref(false)
const clearing = ref(false)
const trash = ref<Awaited<ReturnType<typeof window.lessonApi.listTrash>>['items']>([])
const skipped = ref(0)
const trashError = ref('')
async function showTrash() {
  try {
    const result = await window.lessonApi.listTrash()
    trash.value = result.items
    skipped.value = result.skipped
    trashError.value = ''
    trashOpen.value = true
  } catch (e) {
    trash.value = []
    skipped.value = 0
    trashError.value = e instanceof Error ? e.message : String(e)
    trashOpen.value = true
  }
}

async function clearTrash() {
  if (busy.value || clearing.value || !trash.value.length) return
  clearing.value = true
  try {
    const result = await window.lessonApi.clearTrash(trash.value.map(item => item.revision))
    if (result.canceled) return
    if (result.failed.length) {
      message.warning(`已清理 ${result.removed} 条，${result.failed.length} 条未清理。请核对后重试。`)
    } else {
      message.success(`已清理 ${result.removed} 条回收站记录`)
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    if (trashOpen.value) await showTrash()
    clearing.value = false
  }
}

async function restore(id: string) {
  if (busy.value || clearing.value) return
  busy.value = true
  try {
    const result = await window.lessonApi.restoreNote(id)
    message.info(result.message || '已还原')
    await store.refresh()
    await showTrash()
  } catch (e) { message.error(String(e)) }
  finally { busy.value = false }
}

function remove() {
  const note = current.value
  if (!note) return
  if (dirty.value) return message.warning('请先保存修改，再移到回收站')
  dialog.warning({
    title: '移到回收站？',
    content: `《${note.title}》将从「${note.subject}」手册移到回收站。笔记中心的 Markdown 原件会保留。`,
    positiveText: '移到回收站',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        if (store.selectedId !== note.id || dirty.value) return message.warning('笔记已变更，请重新确认')
        await store.removeNote()
        moveSubject.value = null
        allowCreate.value = false
        newSubject.value = ''
        message.success('已移到回收站')
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      }
    },
  })
}

async function addToStudy() {
  if (dirty.value) return message.warning('请先保存修改，再加入复习')
  busy.value = true
  try {
    const result = await window.lessonApi.studyFromNote(store.selectedId)
    await store.refresh()
    message.info(result.duplicate ? '已打开这篇笔记的复习资料' : '已将保存的笔记加入复习')
    store.openStudy(result.id)
  } catch (error) { message.error(String(error)) }
  finally { busy.value = false }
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
    content: '手册和 Word 会更新。笔记中心将按手册内容在目标学科保存副本，原学科文件和外部修改会保留。',
    positiveText: '确认',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await store.recategorize(target, allowCreate.value)
        message.success('已改到「' + target + '」')
        store.selectedId = ''
        store.editorBody = ''
        store.savedBody = ''
        moveSubject.value = null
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
  <div class="notes-layout" :class="{ viewing: showingDetail && current }">
    <aside ref="listPane" class="panel list-panel">
      <div class="list-head">
        <n-button size="small" @click="showTrash">回收站</n-button>
        <NModal v-model:show="trashOpen" preset="card" title="笔记回收站" style="width:min(540px,92vw)">
          <div class="trash-list">
            <p v-if="trashError" role="alert">{{ trashError }}</p>
            <p v-else-if="skipped" role="status">已保留 {{ skipped }} 条异常或无法读取的记录。</p>
            <p v-else-if="!trash.length">回收站为空</p>
            <div v-for="item in trash" :key="item.id" class="trash-row">
              <span>{{ item.subject }} · {{ item.title }}</span>
              <n-button size="small" :disabled="busy || clearing" @click="restore(item.id)">还原</n-button>
            </div>
          </div>
          <template #footer>
            <div class="trash-row">
              <n-button v-if="trashError || skipped" size="small" :disabled="busy || clearing" @click="showTrash">重新读取</n-button>
              <span v-else aria-live="polite">共 {{ trash.length }} 条</span>
              <n-button size="small" type="error" secondary :disabled="!trash.length || busy || clearing" :loading="clearing" @click="clearTrash">
                <template #icon><AppIcon name="trash" :size="15" /></template>
                清空回收站
              </n-button>
            </div>
          </template>
        </NModal>
        <div class="search-field">
          <AppIcon name="search" :size="14" />
          <input v-model="store.noteSearch" type="search" placeholder="搜索标题或学科" aria-label="搜索笔记" />
        </div>
        <div class="list-filters">
          <n-select
            v-model:value="subjectFilter"
            :options="subjectOptions"
            clearable
            placeholder="全部学科"
            size="small"
            style="width: 132px"
          />
          <div class="pill-group">
            <button
              v-for="option in statusOptions"
              :key="option.value"
              class="filter-pill"
              :class="{ active: statusFilter === option.value }"
              @click="statusFilter = option.value"
            >
              {{ option.label }}
            </button>
          </div>
        </div>
        <div class="list-count">
          {{ filtered.length }} 篇
          <span v-if="filtered.length !== store.notes.length"> / 共 {{ store.notes.length }} 篇</span>
        </div>
      </div>

      <div class="note-list">
        <button
          v-for="note in filtered"
          :key="note.id"
          class="note-row"
          :class="{ active: note.id === store.selectedId }"
          @click="onSelect(note)"
        >
          <span class="note-row-top">
            <span class="subject-tag small">{{ note.subject }}</span>
            <span class="status-badge" :class="`tone-${noteStatusInfo(note).tone}`">{{ noteStatusInfo(note).label }}</span>
          </span>
          <span class="note-row-title">{{ note.title }}</span>
          <span class="note-row-meta">{{ note.chars }} 字 · {{ formatRelative(note.updatedAt) }}</span>
        </button>
        <div v-if="!filtered.length" class="empty-inline compact">
          <p>没有符合条件的笔记。清空搜索或筛选再看看。</p>
        </div>
      </div>
    </aside>

    <section class="panel editor-panel">
      <button ref="backButton" class="text-button back-list" @click="showList">返回笔记列表</button>
      <template v-if="current">
        <header class="editor-head">
          <div class="editor-title">
            <div class="editor-tags">
              <span class="subject-tag">{{ current.subject }}</span>
              <span v-if="dirty" class="dirty-tag">修改未保存</span>
            </div>
            <h2>{{ current.title }}</h2>
            <p class="editor-meta">{{ liveChars }} 字 · 更新于 {{ formatDateTime(current.updatedAt) }}</p>
          </div>
          <div class="editor-actions">
            <div class="segmented" role="group" aria-label="编辑模式">
              <button :class="{ active: !store.previewMode }" @click="store.previewMode = false">源码</button>
              <button :class="{ active: store.previewMode }" @click="store.previewMode = true">预览</button>
            </div>
            <n-button size="small" type="primary" :disabled="!dirty" :loading="busy" @click="save">保存</n-button>
            <n-button size="small" :disabled="busy" @click="addToStudy">加入复习</n-button>
            <n-button size="small" @click="redeliver">重新投递</n-button>
            <n-button size="small" type="error" ghost @click="remove">删除</n-button>
          </div>
        </header>

        <div class="recat-bar">
          <span class="recat-label">归到学科</span>
          <n-select v-model:value="moveSubject" :options="subjectOptions" size="small" style="width: 140px" />
          <n-checkbox v-model:checked="allowCreate">新建</n-checkbox>
          <n-input
            v-if="allowCreate"
            v-model:value="newSubject"
            size="small"
            placeholder="新学科名（≤8字）"
            style="width: 150px"
          />
          <n-button size="small" :disabled="dirty" @click="recategorize">改学科</n-button>
          <span v-if="dirty" class="recat-hint">保存后才能改学科</span>
          <span class="save-hint">保存时保留已有 Markdown</span>
        </div>

        <div class="editor-canvas">
          <textarea
            v-if="!store.previewMode"
            v-model="store.editorBody"
            class="source-editor"
            spellcheck="false"
            aria-label="笔记正文"
            placeholder="从左侧选一篇笔记开始编辑"
          ></textarea>
          <div v-else class="md-preview paper-sheet" v-html="previewHtml"></div>
        </div>
      </template>
      <div v-else class="editor-empty">
        <span class="editor-empty-mark">“</span>
        <h3>挑一篇笔记开始</h3>
        <p>左边按学科、状态或关键词找到它，右边可以直接改正文，也可以看排版后的预览。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.notes-layout {
  display: grid;
  grid-template-columns: 308px minmax(0, 1fr);
  gap: var(--stack-gap);
  height: calc(100vh - 145px);
  min-height: 420px;
  align-items: stretch;
}

.list-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 12px 10px 8px;
}

.trash-list { max-height: 50vh; overflow-y: auto; overflow-wrap: anywhere }
.trash-row { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:8px 0; overflow-wrap:anywhere }
.trash-row > span { min-width: 0 }
.trash-row > button { flex-shrink: 0 }
.list-head {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 0 2px 12px;
  border-bottom: 1px solid var(--line);
  flex: 0 0 auto;
}

.search-field {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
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
  font-size: 11.5px;
  color: var(--ink);
}

.search-field input::placeholder {
  color: var(--faint);
}

.list-filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.list-count {
  font-size: 11px;
  color: var(--muted);
}

.note-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 0 6px;
  margin-right: -4px;
  padding-right: 2px;
}

.note-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 9px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  text-align: left;
  transition: background 160ms ease, border-color 160ms ease;
}

.note-row:hover {
  background: var(--surface-2);
}

.note-row.active {
  background: var(--brand-soft);
  border-color: color-mix(in srgb, var(--brand) 26%, transparent);
  box-shadow: inset 2px 0 0 var(--brand);
}

.note-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.note-row-title {
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink);
  font-weight: 500;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.note-row-meta {
  font-size: 10.5px;
  color: var(--muted);
}

.editor-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  padding: var(--panel-pad);
}

.editor-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.editor-title {
  min-width: 0;
  flex: 1;
}

.editor-tags {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dirty-tag {
  padding: 2px 8px;
  border-radius: 2px;
  font-size: 10.5px;
  color: var(--warn);
  background: var(--warn-soft);
}

.editor-title h2 {
  margin: 8px 0 0;
  font: 600 18px/1.45 var(--font-display);
  color: var(--ink);
  overflow-wrap: anywhere;
}

.editor-meta {
  margin: 5px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}

.editor-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}

.recat-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  flex: 0 0 auto;
}

.recat-label {
  font-size: 11.5px;
  color: var(--muted);
}

.recat-hint {
  font-size: 11px;
  color: var(--warn);
}

.save-hint {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--faint);
}

.editor-canvas {
  flex: 1;
  min-height: 0;
  margin-top: 10px;
  display: flex;
}

.source-editor {
  flex: 1;
  width: 100%;
  min-height: 0;
  padding: 12px 14px;
  border-radius: 2px;
  border: 1px solid var(--line);
  outline: none;
  resize: none;
  background: var(--surface-2);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.75;
  transition: border-color 160ms ease;
}

.source-editor:focus {
  border-color: var(--brand);
}

.paper-sheet {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 22px 22px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--bg);
}

.editor-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  color: var(--muted);
  padding: 30px;
}

.editor-empty-mark {
  font: 700 44px/1 var(--font-display);
  color: var(--line-strong);
}

.editor-empty h3 {
  margin: 4px 0 0;
  font: 600 16px/1.4 var(--font-display);
  color: var(--ink-2);
}

.editor-empty p {
  max-width: 340px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
}

@media (max-width: 1080px) {
  .notes-layout {
    grid-template-columns: 260px minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .notes-layout {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }
  .list-panel {
    height: 380px;
  }
  .editor-panel {
    min-height: 420px;
  }
}

@media (max-height: 640px) {
  .notes-layout {
    height: calc(100vh - 132px);
    min-height: 360px;
  }
}
.back-list { display: none; }
@media (max-width: 980px) {
  .notes-layout { grid-template-columns: minmax(0, 1fr); height: auto; }
  .notes-layout.viewing .list-panel, .notes-layout:not(.viewing) .editor-panel { display: none; }
  .notes-layout .list-panel { height: max(360px, calc(100vh - 140px)); }
  .back-list { display: block; align-self: flex-start; }
  .editor-panel { height: auto; overflow: visible; }
  .editor-canvas { min-height: 260px; }
  .editor-head, .editor-actions, .editor-tags { flex-wrap: wrap; gap: 8px; }
  .editor-title { flex-basis: 100%; }
}
</style>
