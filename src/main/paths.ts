import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface AppSettings {
  workspaceDir: string
  dshExe: string
  dshCli: string
  dshGui: string
  dshProfile: string
}

export interface AppPaths {
  userDataDir: string
  settingsFile: string
  workspace: string
  outputDir: string
  manualsDir: string
  statePath: string
  pollLog: string
  notesDir: string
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

export function defaultSettings(documentsDir: string): AppSettings {
  return {
    workspaceDir: join(documentsDir, '课程助手'),
    dshExe: '',
    dshCli: '',
    dshGui: process.env.DSH_GUI || 'http://127.0.0.1:3080',
    dshProfile: 'web',
  }
}

export function loadSettings(userDataDir: string, defaults: AppSettings): AppSettings {
  const file = join(userDataDir, 'settings.json')
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<AppSettings>
    return { ...defaults, ...raw, dshGui: normalizeGui(raw.dshGui ?? defaults.dshGui) }
  } catch {
    return { ...defaults }
  }
}

export function normalizeGui(value: string): string {
  const text = String(value || '').trim() || 'http://127.0.0.1:3080'
  const withProto = /^https?:\/\//i.test(text) ? text : 'http://' + text
  return withProto.replace(/\/+$/, '')
}

export function saveSettings(userDataDir: string, settings: AppSettings): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify(settings, null, 2) + '\n', 'utf8')
}

export function ensureLoopPaths(paths: AppPaths): void {
  for (const dir of [paths.workspace, paths.outputDir, paths.manualsDir, paths.notesDir, paths.stateDir, dirname(paths.appLog)]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  }
}

export function buildPaths(
  userDataDir: string,
  settings: AppSettings,
  resourceRoot: { foregroundScript: string; pluginSourceDir: string; coursemapSourceDir?: string; memoryEvolveSourceDir?: string },
): AppPaths {
  const workspace = settings.workspaceDir
  const outputDir = join(workspace, '知识地图')
  const stateDir = join(workspace, '.state')
  return {
    userDataDir,
    settingsFile: join(userDataDir, 'settings.json'),
    workspace,
    outputDir,
    manualsDir: join(outputDir, '.state', 'manuals'),
    statePath: join(outputDir, '.state', 'state.json'),
    pollLog: join(outputDir, '.state', 'poll.log'),
    notesDir: join(workspace, '笔记中心'),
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
    coursemapSourceDir: resourceRoot.coursemapSourceDir ?? '',
    memoryEvolveSourceDir: resourceRoot.memoryEvolveSourceDir ?? '',
  }
}
