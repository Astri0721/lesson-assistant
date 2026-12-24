import type { AppSettingsPatch, WindowBounds } from './settings'
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, isRecord } from './settings'
import type {
  ControlPatch,
  ImportEpisodeInput,
  ImportStartPayload,
  LogKind,
  NoteActionPayload,
  PluginKey,
  StudyImportFilesPayload,
  StudyImportImagePayload,
} from './ipc'

export class IpcValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IpcValidationError'
  }
}

const LOG_KINDS: readonly LogKind[] = ['poll', 'delivery', 'engine', 'app']
const PLUGIN_KEYS: readonly PluginKey[] = ['coursemap', 'memory-evolve', 'course-notes', 'study-notes']
const NOTE_ACTIONS: readonly NoteActionPayload['action'][] = ['edit', 'recategorize', 'delete', 'redeliver']
const MAX_ID_LENGTH = 400
const MAX_ANSWER_LENGTH = 2_000_000

function fail(message: string): never {
  throw new IpcValidationError(message)
}

function requireString(value: unknown, label: string, options: { allowEmpty?: boolean; max?: number } = {}): string {
  if (typeof value !== 'string') fail(`${label} 必须是字符串`)
  const max = options.max ?? 500
  if (value.length > max) fail(`${label} 过长（最多 ${max} 个字符）`)
  const text = value.trim()
  if (!options.allowEmpty && text === '') fail(`${label} 不能为空`)
  return text
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') fail(`${label} 必须是布尔值`)
  return value
}

function requireInteger(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) fail(`${label} 必须是整数`)
  if (value < min || value > max) fail(`${label} 必须在 ${min} 到 ${max} 之间`)
  return value
}

export function parseId(value: unknown, label = '标识'): string {
  const id = requireString(value, label, { max: MAX_ID_LENGTH })
  if (/[\u0000-\u001f\u007f]/u.test(id)) fail(`${label} 包含非法字符`)
  return id
}

export function parseLogKind(value: unknown): LogKind {
  if (typeof value !== 'string' || !LOG_KINDS.includes(value as LogKind)) fail('未知的日志类型')
  return value as LogKind
}

export function parsePluginKey(value: unknown): PluginKey {
  if (typeof value !== 'string' || !PLUGIN_KEYS.includes(value as PluginKey)) fail('未知的 DSH 插件')
  return value as PluginKey
}

export function parseSearchInput(value: unknown): string {
  return requireString(value, '链接或关键词', { max: 4000 })
}

export function parseControlPatch(value: unknown): ControlPatch {
  if (!isRecord(value)) fail('控制参数格式不正确')
  const patch: ControlPatch = {}
  if (value.enabled !== undefined) patch.enabled = requireBoolean(value.enabled, '生成开关')
  if (value.pollIntervalMs !== undefined) patch.pollIntervalMs = requireInteger(value.pollIntervalMs, '轮询间隔', 1000, 300000)
  if (value.stablePolls !== undefined) patch.stablePolls = requireInteger(value.stablePolls, '稳定次数', 1, 10)
  if (value.bridgePollMs !== undefined) patch.bridgePollMs = requireInteger(value.bridgePollMs, '桥接轮询间隔', 1000, 60000)
  if (value.deliverEnabled !== undefined) patch.deliverEnabled = requireBoolean(value.deliverEnabled, '自动投递开关')
  if (value.serialization !== undefined) patch.serialization = requireBoolean(value.serialization, '队列串行开关')
  if (Object.keys(patch).length === 0) fail('没有可更新的控制参数')
  return patch
}

export function parseNoteAction(id: unknown, body: unknown): { id: string; payload: NoteActionPayload } {
  const noteId = parseId(id, '笔记 id')
  if (!isRecord(body)) fail('笔记操作参数格式不正确')
  const action = body.action
  if (typeof action !== 'string' || !NOTE_ACTIONS.includes(action as NoteActionPayload['action'])) fail('未知的笔记操作')
  const payload: NoteActionPayload = { action: action as NoteActionPayload['action'] }
  if (payload.action === 'edit') {
    if (typeof body.body !== 'string') fail('笔记正文必须是字符串')
    if (body.body.length > MAX_ANSWER_LENGTH) fail('笔记正文过长')
    payload.body = body.body
  } else if (payload.action === 'recategorize') {
    payload.subject = requireString(body.subject, '目标学科', { max: 80 })
    if (body.create !== undefined) payload.create = requireBoolean(body.create, 'create')
  }
  return { id: noteId, payload }
}

export function parseImportStartPayload(value: unknown): ImportStartPayload {
  if (!isRecord(value)) fail('导入参数格式不正确')
  if (!Array.isArray(value.episodes) || value.episodes.length === 0) fail('没有勾选任何一集')
  if (value.episodes.length > 100) fail('一次选择的集数过多')
  const episodes: ImportEpisodeInput[] = value.episodes.map((raw, i) => {
    if (!isRecord(raw)) fail(`第 ${i + 1} 集数据格式不正确`)
    const bvid = requireString(raw.bvid, `第 ${i + 1} 集的 bvid`, { max: 40 })
    const index = raw.index === undefined ? i + 1 : requireInteger(raw.index, '集数序号', 0, 100000)
    return {
      ...raw,
      index,
      title: typeof raw.title === 'string' ? raw.title : '',
      bvid,
      cid: raw.cid === null || raw.cid === undefined ? null : Number(raw.cid) || null,
      aid: raw.aid === null || raw.aid === undefined ? null : Number(raw.aid) || null,
    }
  })
  const maxEpisodes = requireInteger(value.maxEpisodes, '导入上限', 1, 60)
  const autoDeliver = value.autoDeliver === undefined ? false : requireBoolean(value.autoDeliver, '自动投递')
  const collection = isRecord(value.collection) ? value.collection : fail('合集信息格式不正确')
  return { episodes, maxEpisodes, autoDeliver, collection }
}

function parseSubject(value: unknown): string {
  if (typeof value !== 'string') fail('学科必须是字符串')
  const subject = value.trim().slice(0, 40)
  return subject || '未分类'
}

export function parseStudyImportFiles(value: unknown): StudyImportFilesPayload {
  if (!isRecord(value)) fail('导入参数格式不正确')
  if (!Array.isArray(value.files) || value.files.length === 0) fail('请选择要导入的资料')
  if (value.files.length > 50) fail('一次最多选择 50 个资料文件')
  const files = value.files.map((file, i) => requireString(file, `第 ${i + 1} 个文件路径`, { max: 1000 }))
  return { files, subject: parseSubject(value.subject) }
}

export function parseStudyImportImage(value: unknown): StudyImportImagePayload {
  if (!isRecord(value)) fail('图片导入参数格式不正确')
  const dataUrl = requireString(value.dataUrl, '图片数据', { max: 30_000_000 })
  if (!/^data:image\/(png|jpeg|jpg|webp|gif|bmp);base64,/iu.test(dataUrl)) fail('仅支持从剪贴板粘贴图片')
  if (!/^[A-Za-z0-9+/=\s]+$/u.test(dataUrl.slice(dataUrl.indexOf(',') + 1))) fail('图片数据格式不正确')
  return { dataUrl, subject: parseSubject(value.subject) }
}

export function parseStudyQuizAnswer(
  id: unknown,
  questionId: unknown,
  choice: unknown,
): { id: string; questionId: string; choice: number } {
  return {
    id: parseId(id, '资料 id'),
    questionId: parseId(questionId, '题目 id'),
    choice: requireInteger(choice, '选项', 0, 9),
  }
}

export function parseSettingsPatch(value: unknown): AppSettingsPatch {
  if (!isRecord(value)) fail('设置参数格式不正确')
  const patch: AppSettingsPatch = {}
  if (value.workspaceDir !== undefined) patch.workspaceDir = requireString(value.workspaceDir, '工作区目录', { max: 1000 })
  if (value.dshMode !== undefined) {
    if (value.dshMode !== 'auto' && value.dshMode !== 'desktop' && value.dshMode !== 'web') fail('DSH 环境无效')
    patch.dshMode = value.dshMode
  }
  if (value.dshExe !== undefined) patch.dshExe = requireString(value.dshExe, 'DSH 程序路径', { allowEmpty: true, max: 1000 })
  if (value.dshCli !== undefined) patch.dshCli = requireString(value.dshCli, 'DSH 命令路径', { allowEmpty: true, max: 1000 })
  if (value.dshGui !== undefined) patch.dshGui = requireString(value.dshGui, 'DSH 界面地址', { max: 1000 })
  if (value.dshProfile !== undefined) patch.dshProfile = requireString(value.dshProfile, 'DSH 配置名', { allowEmpty: true, max: 100 })
  if (value.notificationsEnabled !== undefined) patch.notificationsEnabled = requireBoolean(value.notificationsEnabled, '通知开关')
  if (value.appearance !== undefined) {
    if (!isRecord(value.appearance)) fail('外观设置格式不正确')
    const appearance: AppSettingsPatch['appearance'] = {}
    if (value.appearance.theme !== undefined) {
      if (value.appearance.theme !== 'dark' && value.appearance.theme !== 'light') fail('主题只能是 dark 或 light')
      appearance.theme = value.appearance.theme
    }
    if (value.appearance.density !== undefined) {
      if (value.appearance.density !== 'compact' && value.appearance.density !== 'comfortable') fail('密度设置不正确')
      appearance.density = value.appearance.density
    }
    if (value.appearance.sidebarCollapsed !== undefined) {
      appearance.sidebarCollapsed = requireBoolean(value.appearance.sidebarCollapsed, '侧栏折叠状态')
    }
    if (value.appearance.terminalEffects !== undefined) {
      appearance.terminalEffects = requireBoolean(value.appearance.terminalEffects, '终端特效开关')
    }
    patch.appearance = appearance
  }
  if (Object.hasOwn(value, 'window')) {
    if (value.window === null) patch.window = null
    else {
      if (!isRecord(value.window)) fail('窗口位置格式不正确')
      const width = Number(value.window.width)
      const height = Number(value.window.height)
      if (!Number.isFinite(width) || !Number.isFinite(height)) fail('窗口尺寸格式不正确')
      if (width < MIN_WINDOW_WIDTH || height < MIN_WINDOW_HEIGHT) fail('窗口尺寸过小')
      const bounds: WindowBounds = {
        width: Math.round(width),
        height: Math.round(height),
        maximized: value.window.maximized === true,
      }
      if (value.window.x !== undefined && value.window.y !== undefined) {
        const x = Number(value.window.x)
        const y = Number(value.window.y)
        if (!Number.isFinite(x) || !Number.isFinite(y)) fail('窗口位置格式不正确')
        bounds.x = Math.round(x)
        bounds.y = Math.round(y)
      }
      patch.window = bounds
    }
  }
  if (Object.keys(patch).length === 0) fail('没有可保存的设置')
  return patch
}
