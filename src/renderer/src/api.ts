import type {
  ConfigSyncResult,
  DshEnvStatus,
  NoteDetail,
  ResolvedImport,
  Snapshot,
  StudyDetail,
  StudyImportResult,
} from './types'

interface LessonApi {
  getState: () => Promise<Snapshot>
  onState: (callback: (snapshot: Snapshot) => void) => () => void
  onNavigate: (callback: (target: { tab?: string; noteId?: string; studyId?: string }) => void) => () => void
  getLogs: (kind: string) => Promise<{ ok: boolean; kind: string; lines: string[] }>
  postControl: (patch: Record<string, unknown>) => Promise<{ ok: boolean; control: Snapshot['control'] }>
  getNote: (id: string) => Promise<{ ok: boolean; note: NoteDetail }>
  postNoteAction: (id: string, action: string, extra?: Record<string, unknown>) => Promise<{ ok: boolean; [key: string]: unknown }>
  startEngine: () => Promise<{ ok: boolean; already?: boolean; started?: boolean; message?: string; error?: string }>
  resolveImport: (input: string) => Promise<ResolvedImport & { ok?: boolean; error?: string }>
  startImport: (payload: Record<string, unknown>) => Promise<{ ok: boolean; job: { id: string; total: number }; queued: number; engineFresh: boolean }>
  cancelImport: () => Promise<{ ok: boolean; message?: string }>
  getDshStatus: () => Promise<{ ok: boolean; status: DshEnvStatus }>
  refreshDsh: () => Promise<{ ok: boolean; status: DshEnvStatus }>
  installDshPlugins: () => Promise<{ ok: boolean; message: string; logs: string[] }>
  installDshPlugin: (key: string) => Promise<{ ok: boolean; message: string; logs: string[] }>
  applyDshConfig: () => Promise<ConfigSyncResult>
  openDshGui: () => Promise<{ ok: boolean; message?: string }>
  restartDsh: () => Promise<{ ok: boolean; message: string }>
  getSettings: () => Promise<{ ok: boolean; settings: Record<string, unknown>; paths: Record<string, string> }>
  saveSettings: (patch: Record<string, unknown>) => Promise<{ ok: boolean; settings: Record<string, unknown>; paths: Record<string, string>; config?: ConfigSyncResult | null }>
  pickWorkspace: () => Promise<{ ok: boolean; canceled?: boolean; workspaceDir?: string; paths?: Record<string, string>; config?: ConfigSyncResult | null }>
  openWorkspace: () => Promise<{ ok: boolean; error?: string }>
  testNotification: () => Promise<{ ok: boolean; message: string }>
  pickStudyFiles: () => Promise<{ ok: boolean; files: string[] }>
  importStudyFiles: (payload: { files: string[]; subject: string }) => Promise<StudyImportResult>
  importStudyImage: (payload: { dataUrl: string; subject: string }) => Promise<StudyImportResult>
  getStudyDetail: (id: string) => Promise<{ ok: boolean; detail?: StudyDetail; message?: string }>
  retryStudy: (id: string) => Promise<{ ok: boolean; message?: string }>
  getPathForFile: (file: File) => string
}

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
export const subscribeNavigate = (callback: (target: { tab?: string; noteId?: string; studyId?: string }) => void) =>
  window.lessonApi.onNavigate(callback)
export const getLogs = (kind: string) => call(() => window.lessonApi.getLogs(kind))
export const postControl = (patch: Record<string, unknown>) => call(() => window.lessonApi.postControl(patch))
export const getNote = (id: string) => call(() => window.lessonApi.getNote(id))

export type NoteAction = 'edit' | 'recategorize' | 'delete' | 'redeliver'
export const postNoteAction = (id: string, action: NoteAction, extra: Record<string, unknown> = {}) =>
  call(() => window.lessonApi.postNoteAction(id, action, extra))

export const startEngine = () => call(() => window.lessonApi.startEngine())
export const resolveImport = (input: string) => call(() => window.lessonApi.resolveImport(input))
export const startImport = (payload: {
  episodes: unknown[]
  maxEpisodes: number
  autoDeliver: boolean
  collection: unknown
}) => call(() => window.lessonApi.startImport(payload))
export const cancelImport = () => call(() => window.lessonApi.cancelImport())

export const getDshStatus = () => call(() => window.lessonApi.getDshStatus())
export const refreshDsh = () => call(() => window.lessonApi.refreshDsh())
export const installDshPlugins = () => call(() => window.lessonApi.installDshPlugins())
export const installDshPlugin = (key: string) => call(() => window.lessonApi.installDshPlugin(key))
export const applyDshConfig = () => call(() => window.lessonApi.applyDshConfig())
export const openDshGui = () => call(() => window.lessonApi.openDshGui())
export const restartDsh = () => call(() => window.lessonApi.restartDsh())
export const getSettings = () => call(() => window.lessonApi.getSettings())
export const saveSettings = (patch: Record<string, unknown>) => call(() => window.lessonApi.saveSettings(patch))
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
export const getPathForFile = (file: File) => window.lessonApi.getPathForFile(file)
