export const SETTINGS_SCHEMA_VERSION = 2

export type DshMode = 'auto' | 'desktop' | 'web'
export type ThemeMode = 'dark' | 'light'
export type DensityMode = 'compact' | 'comfortable'

export interface AppAppearance {
  theme: ThemeMode
  density: DensityMode
  sidebarCollapsed: boolean
  terminalEffects: boolean
}

export interface WindowBounds {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

export interface AppSettings {
  schemaVersion: number
  workspaceDir: string
  dshMode: DshMode
  dshExe: string
  dshCli: string
  dshGui: string
  dshProfile: string
  notificationsEnabled: boolean
  appearance: AppAppearance
  window: WindowBounds | null
}

export interface AppSettingsPatch {
  workspaceDir?: string
  dshMode?: DshMode
  dshExe?: string
  dshCli?: string
  dshGui?: string
  dshProfile?: string
  notificationsEnabled?: boolean
  appearance?: Partial<AppAppearance>
  window?: WindowBounds | null
}

export const MIN_WINDOW_WIDTH = 800
export const MIN_WINDOW_HEIGHT = 520

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeGui(value: string): string {
  const text = String(value || '').trim() || 'http://127.0.0.1:3080'
  const withProto = /^https?:\/\//i.test(text) ? text : 'http://' + text
  return withProto.replace(/\/+$/, '')
}

export function defaultAppearance(): AppAppearance {
  return {
    theme: 'dark',
    density: 'compact',
    sidebarCollapsed: false,
    terminalEffects: true,
  }
}

export function normalizeAppearance(value: unknown, fallback: AppAppearance = defaultAppearance()): AppAppearance {
  const raw = isRecord(value) ? value : {}
  return {
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : fallback.theme,
    density: raw.density === 'comfortable' || raw.density === 'compact' ? raw.density : fallback.density,
    sidebarCollapsed: typeof raw.sidebarCollapsed === 'boolean' ? raw.sidebarCollapsed : fallback.sidebarCollapsed,
    terminalEffects: typeof raw.terminalEffects === 'boolean' ? raw.terminalEffects : fallback.terminalEffects,
  }
}

export function normalizeWindowBounds(value: unknown): WindowBounds | null {
  if (!isRecord(value)) return null
  const width = Number(value.width)
  const height = Number(value.height)
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  if (width < MIN_WINDOW_WIDTH || height < MIN_WINDOW_HEIGHT || width > 6000 || height > 4000) return null
  const bounds: WindowBounds = {
    width: Math.round(width),
    height: Math.round(height),
    maximized: value.maximized === true,
  }
  const x = Number(value.x)
  const y = Number(value.y)
  if (Number.isFinite(x) && Number.isFinite(y)) {
    bounds.x = Math.round(x)
    bounds.y = Math.round(y)
  }
  return bounds
}

export function defaultSettings(documentsDir: string, dshGui = 'http://127.0.0.1:3080'): AppSettings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    workspaceDir: joinPath(documentsDir, '课程助手'),
    dshMode: 'auto',
    dshExe: '',
    dshCli: '',
    dshGui: normalizeGui(dshGui),
    dshProfile: 'web',
    notificationsEnabled: true,
    appearance: defaultAppearance(),
    window: null,
  }
}

function joinPath(base: string, child: string): string {
  const trimmed = base.replace(/[\\/]+$/u, '')
  return `${trimmed}\\${child}`
}

/**
 * 将任意旧版/损坏的设置对象整理成 v2 结构。
 * 纯函数，不读写文件、不依赖 Electron，便于单测迁移逻辑。
 */
export function migrateSettings(raw: unknown, defaults: AppSettings): { settings: AppSettings; migrated: boolean } {
  const safeDefaults: AppSettings = {
    ...defaults,
    appearance: normalizeAppearance(defaults.appearance),
    window: normalizeWindowBounds(defaults.window),
  }
  if (!isRecord(raw)) return { settings: safeDefaults, migrated: false }
  const version = typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion) ? raw.schemaVersion : 1
  const migrated = version < SETTINGS_SCHEMA_VERSION
  const text = (value: unknown, fallback: string): string => (typeof value === 'string' ? value.trim() : fallback)
  const settings: AppSettings = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    workspaceDir: text(raw.workspaceDir, safeDefaults.workspaceDir) || safeDefaults.workspaceDir,
    dshMode: raw.dshMode === 'desktop' || raw.dshMode === 'web' ? raw.dshMode : 'auto',
    dshExe: text(raw.dshExe, safeDefaults.dshExe),
    dshCli: text(raw.dshCli, safeDefaults.dshCli),
    dshGui: normalizeGui(typeof raw.dshGui === 'string' ? raw.dshGui : safeDefaults.dshGui),
    dshProfile: text(raw.dshProfile, safeDefaults.dshProfile) || 'web',
    notificationsEnabled: raw.notificationsEnabled !== false,
    appearance: normalizeAppearance(raw.appearance, migrated ? defaultAppearance() : safeDefaults.appearance),
    window: Object.hasOwn(raw, 'window') ? normalizeWindowBounds(raw.window) : migrated ? null : safeDefaults.window,
  }
  return { settings, migrated }
}

/** 在内存中合并设置补丁；输入校验由 IPC 层负责，这里负责归一化字段。 */
export function applySettingsPatch(current: AppSettings, patch: AppSettingsPatch): AppSettings {
  const appearance = patch.appearance ? normalizeAppearance({ ...current.appearance, ...patch.appearance }, current.appearance) : current.appearance
  let window = current.window
  if (Object.hasOwn(patch, 'window')) {
    window = patch.window === null ? null : normalizeWindowBounds(patch.window) ?? current.window
  }
  return {
    ...current,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    workspaceDir: (patch.workspaceDir ?? current.workspaceDir).trim() || current.workspaceDir,
    dshMode: patch.dshMode ?? current.dshMode,
    dshExe: (patch.dshExe ?? current.dshExe).trim(),
    dshCli: (patch.dshCli ?? current.dshCli).trim(),
    dshGui: normalizeGui(patch.dshGui ?? current.dshGui),
    dshProfile: (patch.dshProfile ?? current.dshProfile).trim() || 'web',
    notificationsEnabled: patch.notificationsEnabled === undefined ? current.notificationsEnabled : Boolean(patch.notificationsEnabled),
    appearance,
    window,
  }
}
