import { app, BrowserWindow, dialog, ipcMain, Menu, shell, Tray } from 'electron'
import { existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { DshManager, type ConfigSyncResult, type PluginKey } from './dsh'
import { buildPaths, defaultSettings, ensureLoopPaths, loadSettings, normalizeGui, saveSettings, type AppPaths, type AppSettings } from './paths'
import { LessonService } from './service'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let trayHintShown = false
let settings: AppSettings
let paths: AppPaths
const service = new LessonService({} as AppPaths)
const dsh = new DshManager({} as AppSettings, {} as AppPaths)
let pollTimer: NodeJS.Timeout | null = null
let recheckTimer: NodeJS.Timeout | null = null
let polling = false
let setupPromise: Promise<{ ok: boolean; message: string; logs: string[] }> | null = null
let missingPrereq = true
let setupState: {
  phase: 'idle' | 'running' | 'done' | 'failed'
  message: string
  logs: string[]
  at: number
  auto: boolean
} = { phase: 'idle', message: '尚未检查 DSH 环境', logs: [], at: 0, auto: false }

function logApp(message: string): void {
  try {
    if (!paths?.appLog) return
    mkdirSync(dirname(paths.appLog), { recursive: true })
    appendFileSync(paths.appLog, `[${new Date().toISOString()}] ${message}\n`, 'utf8')
  } catch {
    /* 忽略日志失败 */
  }
}

function resourceRoot(): {
  foregroundScript: string
  pluginSourceDir: string
  coursemapSourceDir: string
  memoryEvolveSourceDir: string
} {
  const appRoot = app.getAppPath()
  if (app.isPackaged) {
    return {
      foregroundScript: join(process.resourcesPath, 'scripts', 'poll-fg.ps1'),
      pluginSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-course-notes'),
      coursemapSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-video-coursemap'),
      memoryEvolveSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-memory-evolve'),
    }
  }
  return {
    foregroundScript: join(appRoot, 'src', 'main', 'resources', 'poll-fg.ps1'),
    pluginSourceDir: join(appRoot, 'plugin', 'dsh-course-notes'),
    coursemapSourceDir: join(appRoot, 'plugin', 'dsh-video-coursemap'),
    memoryEvolveSourceDir: join(appRoot, 'plugin', 'dsh-memory-evolve'),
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
    return { ...snapshot, dsh: dsh.status(), setup: setupState }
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

async function runSetup(auto: boolean): Promise<{ ok: boolean; message: string; logs: string[] }> {
  if (setupPromise) return setupPromise
  setupState = { phase: 'running', message: auto ? '正在自动检查和安装 DSH 插件…' : '正在检查和安装 DSH 插件…', logs: [], at: Date.now(), auto }
  logApp(`环境检查开始（${auto ? '自动' : '手动'}）`)
  setupPromise = (async (): Promise<{ ok: boolean; message: string; logs: string[] }> => {
    try {
      const status = dsh.status()
      if (!status.cli || !status.profileExists) {
        const message = !status.cli
          ? '没找到 dsh 命令。请先安装 DSH，或稍后在设置里填写 dsh 路径。'
          : '找不到 DSH 配置目录：' + status.profileDir + '（请先启动一次 DSH Web / Desktop）'
        setupState = { phase: 'failed', message, logs: [], at: Date.now(), auto }
        logApp('环境检查：' + message)
        return { ok: false, message, logs: [] }
      }
      const result = await dsh.installMissing((message, logs) => {
        setupState = { phase: 'running', message, logs: logs.slice(-40), at: Date.now(), auto }
        logApp('环境检查进度：' + message)
      })
      setupState = { phase: result.ok ? 'done' : 'failed', message: result.message, logs: result.logs.slice(-40), at: Date.now(), auto }
      logApp('环境检查：' + result.message)
      if (result.logs.length > 0) logApp(result.logs.join('\n'))
      return result
    } catch (error) {
      const message = '环境检查失败：' + (error instanceof Error ? error.message : String(error))
      setupState = { phase: 'failed', message, logs: [], at: Date.now(), auto }
      logApp(message)
      return { ok: false, message, logs: [] }
    }
  })()
  try {
    return await setupPromise
  } finally {
    setupPromise = null
  }
}

function syncProfileConfig(): ConfigSyncResult | null {
  try {
    if (!dsh.status().profileExists) return null
    return dsh.ensureProfileConfig()
  } catch (error) {
    return { ok: false, message: '同步 DSH 配置失败：' + (error instanceof Error ? error.message : String(error)) }
  }
}

async function restartDsh(): Promise<{ ok: boolean; message: string }> {
  const exe = dsh.exe() ?? paths.dshExe
  if (!exe || !existsSync(exe)) {
    return { ok: false, message: '未找到 DSH Desktop 程序，无法自动重启，请手动重启 DSH。' }
  }
  const escaped = exe.replace(/'/g, "''")
  const script = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${escaped}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
  await new Promise<void>((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      stdio: 'ignore',
    })
    child.on('close', () => resolve())
    child.on('error', () => resolve())
  })
  await new Promise((resolve) => setTimeout(resolve, 900))
  const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: dirname(exe) })
  child.unref()
  return { ok: true, message: '已请求重启 DSH Desktop，等待心跳…' }
}

function startRecheck(): void {
  if (recheckTimer) return
  recheckTimer = setInterval(() => {
    void (async () => {
      if (setupPromise) return
      try {
        let status = dsh.status()
        if (!status.cli || !status.profileExists) {
          dsh.refreshDetection()
          status = dsh.status()
        }
        const missing = !status.cli || !status.profileExists
        if (!missing && missingPrereq) {
          missingPrereq = false
          // 启动时已经跑过一次自动检查；只有还没检查过或上次失败时才在 DSH 就绪后补跑。
          if (setupState.phase === 'idle' || setupState.phase === 'failed') void runSetup(true)
          return
        }
        if (!missing && setupState.phase === 'idle') {
          const ready = status.plugins.every((plugin) => plugin.installed && plugin.configured)
          if (!ready) void runSetup(true)
        }
        missingPrereq = missing
      } catch {
        /* 忽略检测错误 */
      }
    })()
  }, 20000)
}

function appIconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'build', 'icon.ico')
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (tray) return
  try {
    tray = new Tray(appIconPath())
    tray.setToolTip('课程助手')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开课程助手', click: () => showMainWindow() },
        { label: '隐藏窗口', click: () => mainWindow?.hide() },
        { type: 'separator' },
        {
          label: '退出课程助手',
          click: () => {
            isQuitting = true
            app.quit()
          },
        },
      ]),
    )
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
  } catch (error) {
    tray = null
    logApp('创建托盘失败：' + (error instanceof Error ? error.message : String(error)))
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    title: '课程助手',
    icon: appIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  mainWindow.on('close', (event) => {
    if (isQuitting || !tray) return
    event.preventDefault()
    mainWindow?.hide()
    if (!trayHintShown) {
      trayHintShown = true
      tray.displayBalloon({
        iconType: 'info',
        title: '课程助手还在后台运行',
        content: '已隐藏到系统托盘，右键托盘图标可以退出程序。',
      })
    }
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
  ipcMain.handle('dsh:refresh', () => {
    dsh.refreshDetection()
    return { ok: true, status: dsh.status() }
  })
  ipcMain.handle('dsh:install-all', async () => {
    return runSetup(false)
  })
  ipcMain.handle('dsh:install-one', (_event, key: PluginKey) => dsh.installOne(key))
  ipcMain.handle('dsh:apply-config', () => {
    const result = syncProfileConfig()
    return result ?? { ok: false, message: '找不到 DSH 配置目录' }
  })
  ipcMain.handle('dsh:open-gui', async () => {
    try {
      await shell.openExternal(paths.dshGui)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('dsh:restart', () => restartDsh())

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
    const config = syncProfileConfig()
    return { ok: true, settings, paths: pathsForRenderer(), config }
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
    const config = syncProfileConfig()
    return { ok: true, workspaceDir: dir, paths: pathsForRenderer(), config }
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
  if (process.platform === 'win32') app.setAppUserModelId('com.lessonassistant.desktop')

  app.on('second-instance', () => {
    showMainWindow()
  })

  app.on('before-quit', () => {
    isQuitting = true
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (recheckTimer) {
      clearInterval(recheckTimer)
      recheckTimer = null
    }
  })

  app.whenReady().then(() => {
    const defaults = defaultSettings(app.getPath('documents'))
    settings = loadSettings(app.getPath('userData'), defaults)
    applyPaths(settings)
    registerIpc()
    startPoller()
    startRecheck()
    createTray()
    createWindow()
    void runSetup(true)
  })

  app.on('activate', () => {
    showMainWindow()
  })

  app.on('window-all-closed', () => {
    if (!tray) app.quit()
  })
}
