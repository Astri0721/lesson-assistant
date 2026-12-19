import { app, type Tray } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { IpcChannels, type NavigateTarget, type PathsPayload } from '../shared/ipc'
import type { SetupState, Snapshot } from '../shared/api-types'
import type { AppSettings, WindowBounds } from '../shared/settings'
import { DshManager } from './dsh'
import { registerIpcHandlers } from './ipc'
import { createDesktopNotifier, createSnapshotWatcher, type SnapshotWatcher } from './notifications'
import {
  applySettingsPatch,
  buildPaths,
  defaultSettings,
  ensureLoopPaths,
  loadSettings,
  saveSettings,
  type AppPaths,
} from './paths'
import { appIconPath, resourceRoot } from './resources'
import { LessonService } from './service'
import { SetupController } from './setup'
import { StudyService } from './study'
import { createTray } from './tray'
import { WindowManager } from './window'

let settings: AppSettings
let paths: AppPaths
const service = new LessonService({} as AppPaths)
const studyService = new StudyService({} as AppPaths)
const dsh = new DshManager({} as AppSettings, {} as AppPaths)

let windows: WindowManager | null = null
let tray: Tray | null = null
let setupController: SetupController | null = null
let notify: ((title: string, body: string, target?: NavigateTarget) => void) | null = null
let handleSnapshot: SnapshotWatcher | null = null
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

const idleSetup: SetupState = { phase: 'idle', message: '尚未检查 DSH 环境', logs: [], at: 0, auto: false }

async function currentSnapshot(): Promise<Snapshot> {
  try {
    const snapshot = await service.snapshot()
    return {
      ...snapshot,
      state: snapshot.state as Snapshot['state'],
      dsh: dsh.status(),
      setup: setupController?.getState() ?? idleSetup,
      study: studyService.snapshot(),
    }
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
      windows?.broadcast(IpcChannels.stateUpdate, snapshot)
      handleSnapshot?.(snapshot)
    } catch (error) {
      logApp('轮询快照失败：' + (error instanceof Error ? error.message : String(error)))
    } finally {
      polling = false
    }
  }
  void tick()
  pollTimer = setInterval(() => void tick(), 3000)
}

function pathsForRenderer(): PathsPayload {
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

// 开发版使用独立 userData，避免和已安装的正式版抢单实例锁、设置和缓存。
const hasUserDataOverride =
  process.argv.some((arg) => arg.startsWith('--user-data-dir')) || Boolean(process.env.LESSON_ASSISTANT_USER_DATA)
if (!app.isPackaged && !hasUserDataOverride) {
  const devUserData = join(app.getPath('appData'), 'lesson-assistant-dev')
  mkdirSync(devUserData, { recursive: true })
  app.setPath('userData', devUserData)
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  if (process.platform === 'win32') {
    app.setAppUserModelId(app.isPackaged ? 'com.lessonassistant.desktop' : 'com.lessonassistant.desktop.dev')
  }

  app.on('second-instance', () => {
    windows?.show()
  })

  app.on('before-quit', () => {
    windows?.setQuitting()
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    setupController?.stop()
    windows?.flushBounds()
  })

  app.whenReady().then(() => {
    const defaults = defaultSettings(app.getPath('documents'), process.env.DSH_GUI || 'http://127.0.0.1:3080')
    settings = loadSettings(app.getPath('userData'), defaults)
    applyPaths(settings)
    setupController = new SetupController({ dsh, getPaths: () => paths, logApp })

    windows = new WindowManager({
      iconPath: appIconPath(),
      getSettings: () => settings,
      saveWindowBounds: (bounds: WindowBounds) => {
        settings = applySettingsPatch(settings, { window: bounds })
        saveSettings(app.getPath('userData'), settings)
      },
      hasTray: () => tray !== null,
      onFirstCloseHidden: () => {
        tray?.displayBalloon({
          iconType: 'info',
          title: '课程助手还在后台运行',
          content: '已隐藏到系统托盘，右键托盘图标可以退出程序。',
        })
      },
      logApp,
    })

    notify = createDesktopNotifier({
      getSettings: () => settings,
      showWindow: () => windows?.show(),
      sendNavigate: (target) => windows?.sendNavigate(target),
      iconPath: appIconPath(),
      logApp,
    })
    handleSnapshot = createSnapshotWatcher((title, body, target) => notify?.(title, body, target))

    tray = createTray({
      iconPath: appIconPath(),
      showWindow: () => windows?.show(),
      hideWindow: () => windows?.hide(),
      quit: () => {
        windows?.setQuitting()
        app.quit()
      },
      logApp,
    })

    windows.create()
    registerIpcHandlers({
      service,
      studyService,
      dsh,
      setup: setupController,
      windows,
      getSettings: () => settings,
      getPaths: () => paths,
      getSnapshot: currentSnapshot,
      pushNotification: (title, body, target) => notify?.(title, body, target),
      applySettingsAndPersist: (next) => {
        saveSettings(app.getPath('userData'), next)
        applyPaths(next)
      },
      syncProfileConfig: () => setupController?.syncProfileConfig() ?? null,
      pathsForRenderer,
      afterRestore: () => {
        applyPaths(settings)
        handleSnapshot?.reset()
      },
    })
    startPoller()
    setupController.startRecheck()
    void setupController.run(true)
  })

  app.on('activate', () => {
    windows?.show()
  })

  app.on('window-all-closed', () => {
    if (!tray) app.quit()
  })
}
