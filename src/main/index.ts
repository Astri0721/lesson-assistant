import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { mkdirSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DshManager, type PluginKey } from './dsh'
import { buildPaths, defaultSettings, ensureLoopPaths, loadSettings, normalizeGui, saveSettings, type AppPaths, type AppSettings } from './paths'
import { LessonService } from './service'

let mainWindow: BrowserWindow | null = null
let settings: AppSettings
let paths: AppPaths
const service = new LessonService({} as AppPaths)
const dsh = new DshManager({} as AppSettings, {} as AppPaths)
let pollTimer: NodeJS.Timeout | null = null
let polling = false

function logApp(message: string): void {
  try {
    if (!paths?.appLog) return
    mkdirSync(dirname(paths.appLog), { recursive: true })
    appendFileSync(paths.appLog, `[${new Date().toISOString()}] ${message}\n`, 'utf8')
  } catch {
    /* 忽略日志失败 */
  }
}

function resourceRoot(): { foregroundScript: string; pluginSourceDir: string } {
  const appRoot = app.getAppPath()
  if (app.isPackaged) {
    return {
      foregroundScript: join(process.resourcesPath, 'scripts', 'poll-fg.ps1'),
      pluginSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-course-notes'),
    }
  }
  return {
    foregroundScript: join(appRoot, 'src', 'main', 'resources', 'poll-fg.ps1'),
    pluginSourceDir: join(appRoot, 'plugin', 'dsh-course-notes'),
  }
}

function applyPaths(next: AppSettings): void {
  settings = next
  paths = buildPaths(app.getPath('userData'), settings, resourceRoot())
  ensureLoopPaths(paths)
  service.updatePaths(paths)
  dsh.update(settings, paths)
  // DSH 可执行文件若未手填，使用自动检测结果，便于“启动引擎”和状态显示。
  if (!paths.dshExe) {
    const detected = dsh.exe()
    if (detected) paths.dshExe = detected
  }
}

async function currentSnapshot() {
  try {
    const snapshot = await service.snapshot()
    return { ...snapshot, dsh: dsh.status() }
  } catch (error) {
    logApp('snapshot 失败：' + (error instanceof Error ? error.stack || error.message : String(error)))
    throw error
  }
}

function startPoller(): void {
  if (pollTimer) return
  const tick = async (): Promise<void> => {
    if (polling) return
    polling = true
    try {
      const snapshot = await currentSnapshot()
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('state:update', snapshot)
      }
    } catch (error) {
      logApp('轮询快照失败：' + (error instanceof Error ? error.message : String(error)))
    } finally {
      polling = false
    }
  }
  void tick()
  pollTimer = setInterval(() => void tick(), 3000)
}

async function autoSetupDsh(): Promise<void> {
  try {
    const status = dsh.status()
    if (!status.cli || !status.profileExists) {
      logApp('启动环境检查：未找到可用的 DSH 命令或配置目录，跳过自动安装。')
      return
    }
    const result = await dsh.installMissing()
    logApp('启动环境检查：' + result.message)
    if (result.logs.length > 0) logApp(result.logs.join('\n'))
  } catch (error) {
    logApp('启动环境检查失败：' + (error instanceof Error ? error.stack || error.message : String(error)))
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    title: '课程助手',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => currentSnapshot())

  ipcMain.handle('logs:get', (_event, kind: string) => service.logs(kind))

  ipcMain.handle('control:post', (_event, patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = {}
    for (const key of ['enabled', 'pollIntervalMs', 'stablePolls', 'bridgePollMs', 'deliverEnabled', 'serialization']) {
      if (Object.hasOwn(patch ?? {}, key)) next[key] = patch[key]
    }
    const control = service.writeControl(next)
    return { ok: true, control }
  })

  ipcMain.handle('note:get', (_event, id: string) => service.getNote(id))
  ipcMain.handle('note:action', (_event, id: string, body: Record<string, unknown>) => service.noteAction(id, body ?? {}))

  ipcMain.handle('engine:start', async () => {
    const exe = dsh.exe() ?? paths.dshExe
    if (exe) paths.dshExe = exe
    return service.startEngine()
  })

  ipcMain.handle('import:resolve', (_event, input: string) => service.resolveImport(input))
  ipcMain.handle('import:start', (_event, payload: Record<string, unknown>) => service.startImport(payload ?? {}))
  ipcMain.handle('import:cancel', () => service.cancelImport())

  ipcMain.handle('dsh:status', () => ({ ok: true, status: dsh.status() }))
  ipcMain.handle('dsh:install-all', async () => {
    const result = await dsh.installMissing()
    return result
  })
  ipcMain.handle('dsh:install-one', (_event, key: PluginKey) => dsh.installOne(key))
  ipcMain.handle('dsh:apply-config', () => dsh.applyConfigOnly())

  ipcMain.handle('settings:get', () => ({ ok: true, settings, paths: pathsForRenderer() }))
  ipcMain.handle('settings:save', (_event, patch: Partial<AppSettings>) => {
    const next: AppSettings = {
      ...settings,
      ...patch,
      dshGui: normalizeGui(patch?.dshGui ?? settings.dshGui),
      workspaceDir: String(patch?.workspaceDir ?? settings.workspaceDir).trim() || settings.workspaceDir,
      dshExe: String(patch?.dshExe ?? settings.dshExe).trim(),
      dshCli: String(patch?.dshCli ?? settings.dshCli).trim(),
      dshProfile: String(patch?.dshProfile ?? settings.dshProfile).trim() || 'web',
    }
    saveSettings(app.getPath('userData'), next)
    applyPaths(next)
    return { ok: true, settings, paths: pathsForRenderer() }
  })

  ipcMain.handle('workspace:pick', async () => {
    const options: Electron.OpenDialogOptions = {
      title: '选择课程助手工作区',
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true }
    const dir = result.filePaths[0] as string
    const next = { ...settings, workspaceDir: dir }
    saveSettings(app.getPath('userData'), next)
    applyPaths(next)
    return { ok: true, workspaceDir: dir, paths: pathsForRenderer() }
  })

  ipcMain.handle('workspace:open', async () => {
    const error = await shell.openPath(paths.workspace)
    return error ? { ok: false, error } : { ok: true }
  })
}

function pathsForRenderer(): Record<string, string> {
  return {
    workspaceDir: paths.workspace,
    outputDir: paths.outputDir,
    manualsDir: paths.manualsDir,
    notesDir: paths.notesDir,
    stateDir: paths.stateDir,
    dshGui: paths.dshGui,
    dshProfileDir: dsh.profileDir(),
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    const defaults = defaultSettings(app.getPath('documents'))
    settings = loadSettings(app.getPath('userData'), defaults)
    applyPaths(settings)
    registerIpc()
    startPoller()
    createWindow()
    void autoSetupDsh()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('window-all-closed', () => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    app.quit()
  })
}
