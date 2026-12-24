import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/api'
import type { ImportProgress, NoteDetail, NoteSummary, ResolvedImport, Snapshot, StudyMeta } from '@/types'
import type { AppAppearance, AppSettings } from '@shared/settings'
import type { PathsPayload } from '@shared/ipc'
import { toImportStartPayload } from '@shared/import-payload'
import { consumeLegacyTheme, setAppearance } from '@/composables/useTheme'

export const useAppStore = defineStore('app', () => {
  const snapshot = ref<Snapshot | null>(null)
  const settings = ref<AppSettings | null>(null)
  const paths = ref<PathsPayload | null>(null)
  const settingsReady = ref(false)
  const lastError = ref('')
  const logKind = ref<'poll' | 'delivery' | 'engine' | 'app'>('poll')
  const logLines = ref<string[]>([])
  const activeTab = ref('overview')
  const noteSearch = ref('')
  const noteSubjectFilter = ref('')
  const studySelectedId = ref('')

  const practice = ref<Record<string, { generatedAt: number; index: number; wrong: string[] }>>({})
  function practicePosition(id: string, generatedAt: number) {
    const saved = practice.value[id]
    return saved?.generatedAt === generatedAt ? saved : null
  }

  const selectedId = ref('')
  const editorBody = ref('')
  const savedBody = ref('')
  const previewMode = ref(false)

  const resolved = ref<ResolvedImport | null>(null)
  const importSelected = ref<number[]>([])
  const importInput = ref('')
  const importLimit = ref(20)
  const importDelivery = ref(false)
  const importing = ref(false)

  const state = computed(() => snapshot.value?.state ?? 'offline')
  const control = computed(() => snapshot.value?.control)
  const notes = computed<NoteSummary[]>(() => snapshot.value?.notes.notes ?? [])
  const subjects = computed(() => snapshot.value?.notes.subjects ?? [])
  const importProgress = computed<ImportProgress | null>(() => snapshot.value?.import ?? null)
  const study = computed(() => snapshot.value?.study ?? null)
  const studyItems = computed<StudyMeta[]>(() => study.value?.items ?? [])

  let unsubscribe: (() => void) | null = null

  async function loadSettings() {
    try {
      const result = await api.getSettings()
      settings.value = result.settings
      paths.value = result.paths
      setAppearance(result.settings.appearance)
      const legacy = consumeLegacyTheme()
      if (legacy && legacy !== result.settings.appearance.theme) {
        const saved = await api.saveSettings({ appearance: { theme: legacy } })
        settings.value = saved.settings
        paths.value = saved.paths
        setAppearance(saved.settings.appearance)
      }
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : String(error)
    } finally {
      settingsReady.value = true
    }
  }

  async function saveAppearance(patch: Partial<AppAppearance>) {
    const result = await api.saveSettings({ appearance: patch })
    settings.value = result.settings
    paths.value = result.paths
    setAppearance(result.settings.appearance)
    return result
  }

  async function refresh() {
    try {
      snapshot.value = await api.getState()
      lastError.value = ''
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : String(error)
    }
  }

  function connect() {
    if (unsubscribe) return
    unsubscribe = api.subscribeState((next) => {
      snapshot.value = next
      lastError.value = ''
    })
  }

  function disconnect() {
    if (unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }

  async function setControl(patch: Record<string, unknown>) {
    const result = await api.postControl(patch)
    if (snapshot.value) snapshot.value.control = result.control
  }

  async function loadLogs(kind: 'poll' | 'delivery' | 'engine' | 'app') {
    logKind.value = kind
    const result = await api.getLogs(kind)
    logLines.value = result.lines.slice(-200)
  }

  const draftTarget = ref('')
  const switching = ref(false)
  async function selectNote(id: string, choice?: 'save' | 'discard') {
    if (!id || switching.value || (draftTarget.value && !choice)) return
    if (id === selectedId.value) {
      activeTab.value = 'notes'
      return
    }
    if (selectedId.value && editorBody.value !== savedBody.value && !choice) {
      draftTarget.value = id
      return
    }
    draftTarget.value = ''
    switching.value = true
    const original = selectedId.value
    const body = editorBody.value
    try {
      if (choice === 'save') await saveNote()
      const result = await api.getNote(id)
      if (original !== selectedId.value || body !== editorBody.value) return
      if (activeTab.value !== 'notes') {
        noteSearch.value = ''
        noteSubjectFilter.value = ''
      }
      selectedId.value = id
      previewMode.value = false
      editorBody.value = savedBody.value = result.note.body
      activeTab.value = 'notes'
    } finally {
      switching.value = false
    }
  }

  function noteSummary(id: string): NoteSummary | undefined {
    return notes.value.find((n) => n.id === id)
  }

  async function saveNote() {
    const id = selectedId.value
    const body = editorBody.value
    const result = await api.postNoteAction(id, 'edit', { body })
    if (selectedId.value === id) savedBody.value = body
    await refresh()
    return result
  }

  async function recategorize(subject: string, create: boolean) {
    const result = await api.postNoteAction(selectedId.value, 'recategorize', { subject, create })
    await refresh()
    return result
  }

  async function removeNote() {
    const result = await api.postNoteAction(selectedId.value, 'delete')
    selectedId.value = ''
    editorBody.value = ''
    savedBody.value = ''
    await refresh()
    return result
  }

  async function redeliverNote() {
    const result = await api.postNoteAction(selectedId.value, 'redeliver')
    await refresh()
    return result
  }

  async function resolveImport(input: string) {
    const result = await api.resolveImport(input)
    resolved.value = result
    importSelected.value = result.defaultSelected.slice()
    return result
  }

  async function startImport(maxEpisodes: number, autoDeliver: boolean) {
    if (!resolved.value) throw new Error('没有解析结果')
    importing.value = true
    try {
      const picked = resolved.value.episodes.filter((ep) => importSelected.value.includes(ep.index))
      const result = await api.startImport(toImportStartPayload(
        picked,
        maxEpisodes,
        autoDeliver,
        resolved.value.collection,
      ))
      await refresh()
      return result
    } finally {
      importing.value = false
    }
  }

  async function cancelImport() {
    return api.cancelImport()
  }

  function openNotes(subject = '') {
    activeTab.value = 'notes'
    noteSubjectFilter.value = subject
  }

  function openStudy(id = '') {
    activeTab.value = 'study'
    if (id) studySelectedId.value = id
  }

  return {
    snapshot,
    settings,
    paths,
    settingsReady,
    lastError,
    logKind,
    activeTab,
    noteSearch,
    noteSubjectFilter,
    logLines,
    selectedId,
    editorBody,
    savedBody,
    previewMode,
    resolved,
    importSelected,
    importing,
    importInput,
    importLimit,
    importDelivery,
    state,
    control,
    notes,
    subjects,
    importProgress,
    study,
    studyItems,
    studySelectedId,
    practice,
    practicePosition,
    loadSettings,
    saveAppearance,
    refresh,
    connect,
    disconnect,
    setControl,
    loadLogs,
    selectNote,
    draftTarget,
    switching,
    noteSummary,
    saveNote,
    recategorize,
    removeNote,
    redeliverNote,
    resolveImport,
    startImport,
    cancelImport,
    openNotes,
    openStudy,
  }
})
