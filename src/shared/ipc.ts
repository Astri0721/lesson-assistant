import type {
  ConfigSyncResult,
  DshEnvStatus,
  NoteDetail,
  ResolvedImport,
  Snapshot,
} from './api-types'
import type { AppSettings, AppSettingsPatch } from './settings'
import type { StudyDetail, StudyImportResult, StudyMeta, StudyQuizState } from './study-types'

/** 主进程与渲染层之间唯一的通道清单。 */
export const IpcChannels = {
  stateGet: 'state:get',
  stateUpdate: 'state:update',
  appNavigate: 'app:navigate',
  logsGet: 'logs:get',
  controlPost: 'control:post',
  noteGet: 'note:get',
  noteAction: 'note:action',
  engineStart: 'engine:start',
  importResolve: 'import:resolve',
  importStart: 'import:start',
  retryImport: 'import:retry',
  listTrash: 'notes:trash',
  clearTrash: 'notes:clear-trash',
  restoreNote: 'notes:restore',
  studyFromNote: 'study:from-note',
  studyReference: 'study:reference',
  importCancel: 'import:cancel',
  dshStatus: 'dsh:status',
  dshRefresh: 'dsh:refresh',
  dshInstallAll: 'dsh:install-all',
  dshInstallOne: 'dsh:install-one',
  dshRollback: 'dsh:rollback',
  dshApplyConfig: 'dsh:apply-config',
  dshOpenGui: 'dsh:open-gui',
  dshRestart: 'dsh:restart',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  workspacePick: 'workspace:pick',
  workspaceOpen: 'workspace:open',
  notificationsTest: 'notifications:test',
  studyPickFiles: 'study:pick-files',
  studyImport: 'study:import',
  studyImportImage: 'study:import-image',
  studyDetail: 'study:detail',
  studyRetry: 'study:retry',
  studyGenerateQuiz: 'study:generate-quiz',
  studyAnswerQuiz: 'study:answer-quiz',
  studyResetQuiz: 'study:reset-quiz',
  backupCreate: 'backup:create',
  backupRestore: 'backup:restore',
} as const

export type LogKind = 'poll' | 'delivery' | 'engine' | 'app'
export type PluginKey = 'coursemap' | 'memory-evolve' | 'course-notes' | 'study-notes'
export type NoteAction = 'edit' | 'recategorize' | 'delete' | 'redeliver'

export interface NavigateTarget {
  tab?: string
  noteId?: string
  studyId?: string
}

export interface ControlPatch {
  enabled?: boolean
  pollIntervalMs?: number
  stablePolls?: number
  bridgePollMs?: number
  deliverEnabled?: boolean
  serialization?: boolean
}

export interface NoteActionPayload {
  action: NoteAction
  body?: string
  subject?: string
  create?: boolean
}

export interface ImportEpisodeInput extends Record<string, unknown> {
  index: number
  title: string
  bvid: string
  cid: number | null
  aid: number | null
  duration?: number
  imported?: boolean
}

export interface ImportStartPayload {
  episodes: ImportEpisodeInput[]
  maxEpisodes: number
  autoDeliver: boolean
  collection: Record<string, unknown>
}

export interface StudyImportFilesPayload {
  files: string[]
  subject: string
}

export interface StudyImportImagePayload {
  dataUrl: string
  subject: string
}

export interface PathsPayload extends Record<string, string> {
  workspaceDir: string
  outputDir: string
  notesDir: string
  studyDir: string
  stateDir: string
  dshGui: string
  dshProfileDir: string
}

export interface LogsResult {
  ok: boolean
  kind: string
  lines: string[]
}

export interface ControlPostResult {
  ok: boolean
  control: Snapshot['control']
}

export interface NoteGetResult {
  ok: boolean
  note: NoteDetail
}

export interface ActionOkResult {
  ok: boolean
  message?: string
  [key: string]: unknown
}

export interface EngineStartResult {
  ok: boolean
  already?: boolean
  started?: boolean
  message?: string
  error?: string
}

export interface ResolveImportResult extends ResolvedImport {
  ok?: boolean
  error?: string
  engineFresh?: boolean
}

export interface ImportStartResult {
  ok: boolean
  job: { id: string; total: number }
  queued: number
  engineFresh: boolean
}

export interface ImportCancelResult {
  ok: boolean
  message?: string
}

export interface DshStatusResult {
  ok: boolean
  status: DshEnvStatus
}

export interface DshInstallResult {
  ok: boolean
  message: string
  logs: string[]
}

export interface BackupCreateResult {
  ok: boolean
  canceled?: boolean
  path?: string
  files?: number
  bytes?: number
  message?: string
}

export interface BackupRestoreResult {
  ok: boolean
  canceled?: boolean
  files?: number
  safetyBackup?: string | null
  message?: string
}

export interface SimpleResult {
  ok: boolean
  message?: string
  error?: string
}

export interface SettingsGetResult {
  ok: boolean
  settings: AppSettings
  paths: PathsPayload
}

export interface SettingsSaveResult extends SettingsGetResult {
  config?: ConfigSyncResult | null
}

export interface WorkspacePickResult {
  ok: boolean
  canceled?: boolean
  workspaceDir?: string
  paths?: PathsPayload
  config?: ConfigSyncResult | null
}

export interface StudyPickResult {
  ok: boolean
  files: string[]
}

export interface StudyDetailResult {
  ok: boolean
  detail?: StudyDetail
  message?: string
}

export interface StudyQuizAnswerResult {
  ok: boolean
  message?: string
  correct?: boolean
  answer?: number
  explanation?: string
  state?: StudyQuizState
  meta?: StudyMeta
}

export interface LessonIpcApi {
  getState: () => Promise<Snapshot>
  onState: (callback: (snapshot: Snapshot) => void) => () => void
  onNavigate: (callback: (target: NavigateTarget) => void) => () => void
  getLogs: (kind: LogKind) => Promise<LogsResult>
  postControl: (patch: ControlPatch) => Promise<ControlPostResult>
  getNote: (id: string) => Promise<NoteGetResult>
  postNoteAction: (id: string, action: NoteAction, extra?: Omit<NoteActionPayload, 'action'>) => Promise<ActionOkResult>
  startEngine: () => Promise<EngineStartResult>
  resolveImport: (input: string) => Promise<ResolveImportResult>
  startImport: (payload: ImportStartPayload) => Promise<ImportStartResult>
  retryImport: (jobId: string, limit: number) => Promise<ImportStartResult>
  listTrash: () => Promise<{ items: { id: string; title: string; subject: string; revision: string }[]; skipped: number }>
  clearTrash: (revisions: string[]) => Promise<{ canceled: boolean; removed: number; failed: string[] }>
  restoreNote: (id: string) => Promise<ActionOkResult>
  studyFromNote: (id: string) => Promise<{ id: string; duplicate: boolean }>
  studyReference: (id: string, questionId: string) => Promise<{ label: string; text: string }>
  cancelImport: () => Promise<ImportCancelResult>
  getDshStatus: () => Promise<DshStatusResult>
  refreshDsh: () => Promise<DshStatusResult>
  installDshPlugins: () => Promise<DshInstallResult>
  installDshPlugin: (key: PluginKey) => Promise<DshInstallResult>
  rollbackDshPlugin: (key: PluginKey) => Promise<DshInstallResult>
  applyDshConfig: () => Promise<ConfigSyncResult>
  openDshGui: () => Promise<SimpleResult>
  restartDsh: () => Promise<DshInstallResult>
  getSettings: () => Promise<SettingsGetResult>
  saveSettings: (patch: AppSettingsPatch) => Promise<SettingsSaveResult>
  pickWorkspace: () => Promise<WorkspacePickResult>
  openWorkspace: () => Promise<{ ok: boolean; error?: string }>
  testNotification: () => Promise<SimpleResult>
  pickStudyFiles: () => Promise<StudyPickResult>
  importStudyFiles: (payload: StudyImportFilesPayload) => Promise<StudyImportResult>
  importStudyImage: (payload: StudyImportImagePayload) => Promise<StudyImportResult>
  getStudyDetail: (id: string) => Promise<StudyDetailResult>
  retryStudy: (id: string) => Promise<SimpleResult>
  generateStudyQuiz: (id: string) => Promise<SimpleResult>
  answerStudyQuiz: (id: string, questionId: string, choice: number) => Promise<StudyQuizAnswerResult>
  resetStudyQuiz: (id: string) => Promise<SimpleResult>
  createBackup: () => Promise<BackupCreateResult>
  restoreBackup: () => Promise<BackupRestoreResult>
  getPathForFile: (file: unknown) => string
}
