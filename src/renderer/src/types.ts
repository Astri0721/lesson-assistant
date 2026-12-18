export interface DocxInfo {
  exists: boolean
  bytes?: number
  updatedAt?: number
}

export interface SubjectInfo {
  subject: string
  videos: number
  notes: number
  docx: DocxInfo
}

export interface NoteSummary {
  id: string
  subject: string
  title: string
  hash: string
  chars: number
  status: string
  sessionId: string
  updatedAt: number
  order?: number
  deliveredAt?: number
  attempts?: number
  lastError?: string
  importedAt?: number
  queued?: boolean
}

export interface LedgerInfo {
  total: number
  counts: { delivered: number; baseline: number; failed: number; gaveup: number }
  primed: boolean
}

export interface PollEvent {
  at: string
  kind: string
  proc?: string
  title?: string
  result?: unknown
  message?: string
  bvid?: string
  danmaku?: number
  comments?: number
}

export interface PipelineStage {
  key: string
  label: string
  done: boolean
  detail: string
}

export interface ImportResult {
  index: number
  title: string
  ok: boolean
  skipped?: boolean
  subject?: string
  message?: string
  ms: number
}

export interface ImportProgress {
  jobId: string
  hasJob: boolean
  cancel: boolean
  collection: { title?: string; kind?: string } | null
  total: number
  state: string
  done: number
  current: { index: number; title: string } | null
  results: ImportResult[]
  errors: number
  startedAt: number
  updatedAt: number
  lastError: string
  engineFresh: boolean
}

export interface Snapshot {
  at: number
  control: {
    enabled: boolean
    pollIntervalMs: number
    stablePolls: number
    bridgePollMs: number
    deliverEnabled: boolean
    serialization: boolean
    requests: unknown[]
  }
  engine: { raw: Record<string, unknown> | null; fresh: boolean }
  engineOnline: boolean
  state: 'running' | 'paused' | 'online' | 'offline'
  foreground: { title: string; proc: string; at: number } | null
  events: PollEvent[]
  pipeline: { title: string; stages: PipelineStage[] }
  import: ImportProgress
  notes: {
    subjects: SubjectInfo[]
    notes: NoteSummary[]
    ledger: LedgerInfo
  }
  env: {
    outputDir: string
    manualsDir: string
    notesDir: string
    dshGui: string
  }
  dsh?: DshEnvStatus
  setup?: SetupState
  study?: StudySnapshot
}

export interface SetupState {
  phase: 'idle' | 'running' | 'done' | 'failed'
  message: string
  logs: string[]
  at: number
  auto: boolean
}

export interface ConfigSyncResult {
  ok: boolean
  message: string
  changed?: boolean
  backup?: string
  skipped?: boolean
}

export interface DshPluginState {
  key: 'coursemap' | 'memory-evolve' | 'course-notes' | 'study-notes'
  id: string
  name: string
  installed: boolean
  version: string
  bundleListed: boolean
  inserted: boolean
  configured: boolean
}

export interface DshEnvStatus {
  cli: string | null
  profile: string
  profileDir: string
  profileExists: boolean
  patchFile: string
  dshExe: string | null
  dshExeExists: boolean
  dshGui: string
  plugins: DshPluginState[]
  pythonRequired: boolean
}

export interface AppSettings {
  workspaceDir: string
  dshExe: string
  dshCli: string
  dshGui: string
  dshProfile: string
  notificationsEnabled: boolean
}

export interface NoteDetail {
  id: string
  subject: string
  title: string
  hash: string
  chars: number
  body: string
  manualFile: string
  manualUpdatedAt: number
}

export interface ImportEpisode {
  index: number
  title: string
  bvid: string
  cid: number | null
  aid: number | null
  duration: number
  imported: boolean
}

export interface ResolvedImport {
  source: unknown
  collection: { title: string; kind: string; count: number; currentPage?: number; mainTitle?: string }
  episodes: ImportEpisode[]
  defaultSelected: number[]
  limits: { defaultMax: number; hardMax: number }
}
import type { StudySnapshot } from '@shared/study-types'

export type {
  StudyDetail,
  StudyDocument,
  StudyDocumentInfo,
  StudyFormula,
  StudyImportResult,
  StudyKeyPoint,
  StudyKind,
  StudyMeta,
  StudyOrigin,
  StudyPitfall,
  StudyResult,
  StudyResultCounts,
  StudySnapshot,
  StudyStatus,
  StudyTerm,
} from '@shared/study-types'
