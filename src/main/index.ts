import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell, Tray } from 'electron'
import { existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { DshManager, type ConfigSyncResult, type PluginKey } from './dsh'
import { applySettingsPatch, buildPaths, defaultSettings, ensureLoopPaths, loadSettings, saveSettings, type AppPaths, type AppSettings } from './paths'
import { LessonService } from './service'
import { StudyService } from './study'
import { IpcChannels } from '../shared/ipc'
import {
  parseControlPatch,
  parseId,
  parseImportStartPayload,
  parseLogKind,
  parseNoteAction,
  parsePluginKey,
  parseSearchInput,
  parseSettingsPatch,
  parseStudyImportFiles,
  parseStudyImportImage,
} from '../shared/ipc-validation'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let trayHintShown = false
let settings: AppSettings
let paths: AppPaths
const service = new LessonService({} as AppPaths)
const studyService = new StudyService({} as AppPaths)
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
const notifyState: {
  seeded: boolean
  notes: Map<string, string>
  importState: string
  study: Map<string, string>
} = {
  seeded: false,
  notes: new Map<string, string>(),
  importState: 'none',
  study: new Map<string, string>(),
}
const liveNotifications = new Set<Notification>()

interface NavigateTarget {
  tab?: string
  noteId?: string
  studyId?: string
}

function pushNotification(title: string, body: string, target?: NavigateTarget): void {
  if (!settings.notificationsEnabled || !Notification.isSupported()) return
  try {
    const notification = new Notification({ title, body, icon: appIconPath() })
    notification.on('click', () => {
      showMainWindow()
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IpcChannels.appNavigate, target ?? {})
      }, 120)
    })
    notification.on('close', () => liveNotifications.delete(notification))
    liveNotifications.add(notification)
    notification.show()
  } catch (error) {
    logApp('发送桌面通知失败：' + (error instanceof Error ? error.message : String(error)))
  }
}

function handleSnapshotNotifications(snapshot: Awaited<ReturnType<typeof currentSnapshot>>): void {
  const notes = snapshot.notes.notes
  const currentIds = new Set(notes.map((note) => note.id))
  const importState = snapshot.import.hasJob ? snapshot.import.state : 'none'

  if (!notifyState.seeded) {
    for (const note of notes) notifyState.notes.set(note.id, note.status)
    notifyState.importState = importState
    for (const item of snapshot.study.items) notifyState.study.set(item.id, item.status)
    notifyState.seeded = true
    return
  }

  for (const note of notes) {
    const previous = notifyState.notes.get(note.id)
    if (previous === undefined) {
      if (note.status === 'delivered') {
        pushNotification('新笔记已生成并投递', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
      } else if (note.status === 'failed' || note.status === 'gaveup') {
        pushNotification('新笔记已生成，但投递失败', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
      } else if (note.status !== 'baseline') {
        pushNotification('新笔记已生成', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
      }
    } else if (previous !== note.status) {
      if (note.status === 'delivered') {
        pushNotification('笔记已投递', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
      } else if (note.status === 'failed' || note.status === 'gaveup') {
        pushNotification(
          note.status === 'gaveup' ? '笔记已停止投递' : '笔记投递失败',
          `${note.subject} · ${note.title}${note.lastError ? '\n' + note.lastError : ''}`,
          { tab: 'notes', noteId: note.id },
        )
      }
    }
    notifyState.notes.set(note.id, note.status)
  }
  for (const id of [...notifyState.notes.keys()]) {
    if (!currentIds.has(id)) notifyState.notes.delete(id)
  }

  const previousImport = notifyState.importState
  if (previousImport !== importState) {
    const name = snapshot.import.collection?.title || '批量导入'
    const wasRunning = previousImport === 'running' || previousImport === 'pending'
    if (wasRunning && importState === 'done') {
      pushNotification(
        snapshot.import.errors > 0 ? '批量导入完成，有失败集' : '批量导入完成',
        `${name}：${snapshot.import.done}/${snapshot.import.total} 集${snapshot.import.errors > 0 ? `，失败 ${snapshot.import.errors} 集` : ''}`,
        { tab: 'import' },
      )
    } else if (wasRunning && importState === 'error') {
      pushNotification('批量导入出错', `${name}${snapshot.import.lastError ? '：' + snapshot.import.lastError : ''}`, { tab: 'import' })
    }
  }
  notifyState.importState = importState

  const studyIds = new Set(snapshot.study.items.map((item) => item.id))
  for (const item of snapshot.study.items) {
    const previous = notifyState.study.get(item.id)
    if (previous !== undefined && previous !== item.status) {
      if (item.status === 'done') {
        pushNotification('复习资料整理好了', `${item.subject} · ${item.title}`, { tab: 'study', studyId: item.id })
      } else if (item.status === 'error') {
        pushNotification(
          '复习资料整理失败',
          `${item.subject} · ${item.title}${item.error ? '\n' + item.error : ''}`,
          { tab: 'study', studyId: item.id },
        )
      }
    }
    notifyState.study.set(item.id, item.status)
  }
  for (const id of [...notifyState.study.keys()]) {
    if (!studyIds.has(id)) notifyState.study.delete(id)
  }
}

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
  studyPluginSourceDir: string
  ocrScript: string
  pdfWorkerPath: string
} {
  const appRoot = app.getAppPath()
  if (app.isPackaged) {
    return {
      foregroundScript: join(process.resourcesPath, 'scripts', 'poll-fg.ps1'),
      pluginSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-course-notes'),
      coursemapSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-video-coursemap'),
      memoryEvolveSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-memory-evolve'),
      studyPluginSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-study-notes'),
      ocrScript: join(process.resourcesPath, 'scripts', 'ocr.ps1'),
      pdfWorkerPath: join(process.resourcesPath, 'dsh-plugins', 'dsh-study-notes', 'build', 'pdf.worker.mjs'),
    }
  }
  return {
    foregroundScript: join(appRoot, 'src', 'main', 'resources', 'poll-fg.ps1'),
    pluginSourceDir: join(appRoot, 'plugin', 'dsh-course-notes'),
    coursemapSourceDir: join(appRoot, 'plugin', 'dsh-video-coursemap'),
    memoryEvolveSourceDir: join(appRoot, 'plugin', 'dsh-memory-evolve'),
    studyPluginSourceDir: join(appRoot, 'plugin', 'dsh-study-notes'),
    ocrScript: join(appRoot, 'src', 'main', 'resources', 'ocr.ps1'),
    pdfWorkerPath: join(appRoot, 'plugin', 'dsh-study-notes', 'build', 'pdf.worker.mjs'),
  }
}

function applyPaths(next: AppSettings): void {
  settings = next
  paths = buildPaths(app.getPath('userData'), settings, resourceRoot())
  ensureLoopPaths(paths)
  service.updatePaths(paths)
  studyService.updatePaths(paths)
  dsh.update(settings, paths)
  // DSH 可执行文件若未手填，使用自动检测结果，便于“启动引擎”和状态显示。
  if (!paths.dshExe) {
    const detected = dsh.exe()
    if (detected) paths.dshExe = detected
  }
  studyService.recover()
}

async function currentSnapshot() {
  try {
    const snapshot = await service.snapshot()
    return { ...snapshot, dsh: dsh.status(), setup: setupState, study: studyService.snapshot() }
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
        if (!win.isDestroyed()) win.webContents.send(IpcChannels.stateUpdate, snapshot)
      }
      handleSnapshotNotifications(snapshot)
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
  ipcMain.handle(IpcChannels.stateGet, () => currentSnapshot())

  ipcMain.handle(IpcChannels.logsGet, (_event, kind: unknown) => service.logs(parseLogKind(kind)))

  ipcMain.handle(IpcChannels.controlPost, (_event, patch: unknown) => {
    const control = service.writeControl(parseControlPatch(patch) as Record<string, unknown>)
    return { ok: true, control }
  })

  ipcMain.handle(IpcChannels.noteGet, (_event, id: unknown) => service.getNote(parseId(id, '笔记 id')))
  ipcMain.handle(IpcChannels.noteAction, (_event, id: unknown, body: unknown) => {
    const parsed = parseNoteAction(id, body)
    return service.noteAction(parsed.id, parsed.payload as unknown as Record<string, unknown>)
  })

  ipcMain.handle(IpcChannels.engineStart, async () => {
    const exe = dsh.exe() ?? paths.dshExe
    if (exe) paths.dshExe = exe
    return service.startEngine()
  })

  ipcMain.handle(IpcChannels.importResolve, (_event, input: unknown) => service.resolveImport(parseSearchInput(input)))
  ipcMain.handle(IpcChannels.importStart, (_event, payload: unknown) =>
    service.startImport(parseImportStartPayload(payload) as unknown as Record<string, unknown>),
  )
  ipcMain.handle(IpcChannels.importCancel, () => service.cancelImport())

  ipcMain.handle(IpcChannels.studyPickFiles, async () => {
    const options: Electron.OpenDialogOptions = {
      title: '选择复习资料',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '复习资料', extensions: ['pdf', 'pptx', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'txt', 'md'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return { ok: !result.canceled, files: result.canceled ? [] : result.filePaths }
  })
  ipcMain.handle(IpcChannels.studyImport, (_event, payload: unknown) => {
    const parsed = parseStudyImportFiles(payload)
    return studyService.importPaths(parsed.files, parsed.subject)
  })
  ipcMain.handle(IpcChannels.studyImportImage, (_event, payload: unknown) => {
    const parsed = parseStudyImportImage(payload)
    return studyService.importImageData(parsed.dataUrl, parsed.subject)
  })
  ipcMain.handle(IpcChannels.studyDetail, (_event, id: unknown) => {
    const detail = studyService.detail(parseId(id, '资料 id'))
    return detail ? { ok: true, detail } : { ok: false, message: '找不到这份资料。' }
  })
  ipcMain.handle(IpcChannels.studyRetry, (_event, id: unknown) => studyService.retry(parseId(id, '资料 id')))

  ipcMain.handle(IpcChannels.dshStatus, () => ({ ok: true, status: dsh.status() }))
  ipcMain.handle(IpcChannels.dshRefresh, () => {
    dsh.refreshDetection()
    return { ok: true, status: dsh.status() }
  })
  ipcMain.handle(IpcChannels.dshInstallAll, async () => {
    return runSetup(false)
  })
  ipcMain.handle(IpcChannels.dshInstallOne, (_event, key: unknown) => dsh.installOne(parsePluginKey(key) as PluginKey))
  ipcMain.handle(IpcChannels.dshApplyConfig, () => {
    const result = syncProfileConfig()
    return result ?? { ok: false, message: '找不到 DSH 配置目录' }
  })
  ipcMain.handle(IpcChannels.dshOpenGui, async () => {
    try {
      await shell.openExternal(paths.dshGui)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle(IpcChannels.dshRestart, () => restartDsh())

  ipcMain.handle(IpcChannels.settingsGet, () => ({ ok: true, settings, paths: pathsForRenderer() }))
  ipcMain.handle(IpcChannels.settingsSave, (_event, rawPatch: unknown) => {
    const next = applySettingsPatch(settings, parseSettingsPatch(rawPatch))
    saveSettings(app.getPath('userData'), next)
    applyPaths(next)
    const config = syncProfileConfig()
    return { ok: true, settings, paths: pathsForRenderer(), config }
  })

  ipcMain.handle(IpcChannels.workspacePick, async () => {
    const options: Electron.OpenDialogOptions = {
      title: '选择课程助手工作区',
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true }
    const dir = result.filePaths[0] as string
    const next = applySettingsPatch(settings, { workspaceDir: dir })
    saveSettings(app.getPath('userData'), next)
    applyPaths(next)
    const config = syncProfileConfig()
    return { ok: true, workspaceDir: dir, paths: pathsForRenderer(), config }
  })

  ipcMain.handle(IpcChannels.workspaceOpen, async () => {
    const error = await shell.openPath(paths.workspace)
    return error ? { ok: false, error } : { ok: true }
  })

  ipcMain.handle(IpcChannels.notificationsTest, () => {
    if (!Notification.isSupported()) return { ok: false, message: '当前系统不支持桌面通知' }
    if (!settings.notificationsEnabled) return { ok: false, message: '桌面通知已在设置中关闭' }
    pushNotification('课程助手', '通知已开启。新笔记、投递结果、批量导入和复习资料整理完成时都会在这里提醒你。', { tab: 'overview' })
    return { ok: true, message: '已发送一条测试通知' }
  })
}

function pathsForRenderer(): Record<string, string> {
  return {
    workspaceDir: paths.workspace,
    outputDir: paths.outputDir,
    manualsDir: paths.manualsDir,
    notesDir: paths.notesDir,
    studyDir: paths.studyDir,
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
    const defaults = defaultSettings(app.getPath('documents'), process.env.DSH_GUI || 'http://127.0.0.1:3080')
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
