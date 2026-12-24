import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { migrateSettings } from '../shared/settings'
import { defaultSettings, normalizeGui, type AppSettings } from '../shared/settings'

export type { AppSettings } from '../shared/settings'
export { applySettingsPatch, defaultSettings, normalizeGui, SETTINGS_SCHEMA_VERSION } from '../shared/settings'

export interface AppPaths {
  build?: import('./resources').ResourceRoot['build']
  userDataDir: string
  settingsFile: string
  workspace: string
  outputDir: string
  manualsDir: string
  statePath: string
  pollLog: string
  notesDir: string
  studyDir: string
  stateDir: string
  ledgerPath: string
  controlPath: string
  enginePath: string
  deliveryLog: string
  importJobPath: string
  importStatusPath: string
  foregroundScript: string
  foregroundOut: string
  dshGui: string
  dshExe: string
  appLog: string
  pluginSourceDir: string
  coursemapSourceDir: string
  memoryEvolveSourceDir: string
  studyPluginSourceDir: string
  ocrScript: string
  pdfWorkerPath: string
}

export const DEFAULTS_CONTROL = {
  version: 1,
  updatedAt: 0,
  enabled: true,
  pollIntervalMs: 15000,
  stablePolls: 2,
  bridgePollMs: 3000,
  deliverEnabled: true,
  serialization: true,
  requests: [] as unknown[],
}

export function loadSettings(userDataDir: string, defaults: AppSettings): AppSettings {
  const file = join(userDataDir, 'settings.json')
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { ...defaults, appearance: { ...defaults.appearance } }
  }
  if (!raw || typeof raw !== 'object' || !('workspaceDir' in raw)
    || typeof raw.workspaceDir !== 'string' || !raw.workspaceDir.trim()) {
    throw new Error('设置缺少有效的工作区路径')
  }
  const { settings, migrated } = migrateSettings(raw, defaults)
  if (migrated) {
    try {
      mkdirSync(userDataDir, { recursive: true })
      const backup = join(userDataDir, 'settings.json.v1.bak')
      if (!existsSync(backup)) writeFileSync(backup, JSON.stringify(raw, null, 2) + '\n', 'utf8')
      saveSettings(userDataDir, settings)
    } catch {
      /* 迁移备份失败不阻止启动 */
    }
  }
  return settings
}

export function saveSettings(userDataDir: string, settings: AppSettings): void {
  mkdirSync(userDataDir, { recursive: true })
  const file = join(userDataDir, 'settings.json')
  const temp = file + '.tmp'
  writeFileSync(temp, JSON.stringify(settings, null, 2) + '\n', 'utf8')
  renameSync(temp, file)
}

export function ensureLoopPaths(paths: AppPaths): void {
  for (const dir of [paths.workspace, paths.outputDir, paths.manualsDir, paths.notesDir, paths.studyDir, paths.stateDir, dirname(paths.appLog)]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  }
}

export function buildPaths(
  userDataDir: string,
  settings: AppSettings,
  resourceRoot: {
    build?: AppPaths['build']
    foregroundScript: string
    pluginSourceDir: string
    coursemapSourceDir?: string
    memoryEvolveSourceDir?: string
    studyPluginSourceDir?: string
    ocrScript?: string
    pdfWorkerPath?: string
  },
): AppPaths {
  const workspace = settings.workspaceDir
  const outputDir = join(workspace, '知识地图')
  const notesDir = join(workspace, '笔记中心')
  const studyDir = join(workspace, '复习资料')
  const stateDir = join(workspace, '.state')
  return {
    userDataDir,
    settingsFile: join(userDataDir, 'settings.json'),
    workspace,
    outputDir,
    manualsDir: join(outputDir, '.state', 'manuals'),
    statePath: join(outputDir, '.state', 'state.json'),
    pollLog: join(outputDir, '.state', 'poll.log'),
    notesDir,
    studyDir,
    stateDir,
    ledgerPath: join(stateDir, 'delivered.json'),
    controlPath: join(stateDir, 'app-control.json'),
    enginePath: join(stateDir, 'engine.json'),
    deliveryLog: join(stateDir, 'delivery.log'),
    importJobPath: join(stateDir, 'import-job.json'),
    importStatusPath: join(stateDir, 'import-status.json'),
    foregroundScript: resourceRoot.foregroundScript,
    foregroundOut: join(outputDir, '.state', 'foreground.txt'),
    dshGui: normalizeGui(settings.dshGui),
    dshExe: settings.dshExe,
    appLog: join(userDataDir, 'logs', 'app.log'),
    pluginSourceDir: resourceRoot.pluginSourceDir,
    build: resourceRoot.build,
    coursemapSourceDir: resourceRoot.coursemapSourceDir ?? '',
    memoryEvolveSourceDir: resourceRoot.memoryEvolveSourceDir ?? '',
    studyPluginSourceDir: resourceRoot.studyPluginSourceDir ?? '',
    ocrScript: resourceRoot.ocrScript ?? '',
    pdfWorkerPath: resourceRoot.pdfWorkerPath ?? '',
  }
}
