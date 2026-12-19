import type {
  ControlPatch,
  LessonIpcApi,
  NavigateTarget,
  NoteAction,
  NoteActionPayload,
} from '@shared/ipc'
import type { AppSettingsPatch } from '@shared/settings'
import type {
  ConfigSyncResult,
  DshEnvStatus,
  NoteDetail,
  ResolvedImport,
  Snapshot,
  StudyDetail,
  StudyImportResult,
} from './types'

export type LessonApi = LessonIpcApi

declare global {
  interface Window {
    lessonApi: LessonApi
  }
}

export class ApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

async function call<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ApiError(message.replace(/^Error invoking remote method '[^']+': (Error: )?/u, ''))
  }
}

export const getState = () => call(() => window.lessonApi.getState())
export const subscribeState = (callback: (snapshot: Snapshot) => void) => window.lessonApi.onState(callback)
export const subscribeNavigate = (callback: (target: NavigateTarget) => void) => window.lessonApi.onNavigate(callback)
export const getLogs = (kind: 'poll' | 'delivery' | 'engine' | 'app') => call(() => window.lessonApi.getLogs(kind))
export const postControl = (patch: ControlPatch) => call(() => window.lessonApi.postControl(patch))
export const getNote = (id: string) => call(() => window.lessonApi.getNote(id))

export type { NoteAction }
export const postNoteAction = (id: string, action: NoteAction, extra: Omit<NoteActionPayload, 'action'> = {}) =>
  call(() => window.lessonApi.postNoteAction(id, action, extra))

export const startEngine = () => call(() => window.lessonApi.startEngine())
export const resolveImport = (input: string) => call(() => window.lessonApi.resolveImport(input))
export const startImport = (payload: {
  episodes: unknown[]
  maxEpisodes: number
  autoDeliver: boolean
  collection: unknown
}) => call(() => window.lessonApi.startImport(payload as Parameters<LessonApi['startImport']>[0]))
export const cancelImport = () => call(() => window.lessonApi.cancelImport())

export const getDshStatus = () => call(() => window.lessonApi.getDshStatus())
export const refreshDsh = () => call(() => window.lessonApi.refreshDsh())
export const installDshPlugins = () => call(() => window.lessonApi.installDshPlugins())
export const installDshPlugin = (key: Parameters<LessonApi['installDshPlugin']>[0]) =>
  call(() => window.lessonApi.installDshPlugin(key))
export const rollbackDshPlugin = (key: Parameters<LessonApi['rollbackDshPlugin']>[0]) =>
  call(() => window.lessonApi.rollbackDshPlugin(key))
export const applyDshConfig = () => call(() => window.lessonApi.applyDshConfig())
export const openDshGui = () => call(() => window.lessonApi.openDshGui())
export const restartDsh = () => call(() => window.lessonApi.restartDsh())
export const getSettings = () => call(() => window.lessonApi.getSettings())
export const saveSettings = (patch: AppSettingsPatch) => call(() => window.lessonApi.saveSettings(patch))
export const pickWorkspace = () => call(() => window.lessonApi.pickWorkspace())
export const openWorkspace = () => call(() => window.lessonApi.openWorkspace())
export const testNotification = () => call(() => window.lessonApi.testNotification())
export const pickStudyFiles = () => call(() => window.lessonApi.pickStudyFiles())
export const importStudyFiles = (files: string[], subject: string) =>
  call(() => window.lessonApi.importStudyFiles({ files, subject }))
export const importStudyImage = (dataUrl: string, subject: string) =>
  call(() => window.lessonApi.importStudyImage({ dataUrl, subject }))
export const getStudyDetail = (id: string) => call(() => window.lessonApi.getStudyDetail(id))
export const retryStudy = (id: string) => call(() => window.lessonApi.retryStudy(id))
export const generateStudyQuiz = (id: string) => call(() => window.lessonApi.generateStudyQuiz(id))
export const answerStudyQuiz = (id: string, questionId: string, choice: number) =>
  call(() => window.lessonApi.answerStudyQuiz(id, questionId, choice))
export const resetStudyQuiz = (id: string) => call(() => window.lessonApi.resetStudyQuiz(id))
export const createBackup = () => call(() => window.lessonApi.createBackup())
export const restoreBackup = () => call(() => window.lessonApi.restoreBackup())
export const getPathForFile = (file: File) => window.lessonApi.getPathForFile(file)

export type { AppSettingsPatch, ConfigSyncResult, DshEnvStatus, NoteDetail, ResolvedImport, StudyDetail, StudyImportResult }
