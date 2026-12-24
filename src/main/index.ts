import { app, dialog, type Tray } from 'electron'
import { snapshotNotes } from './note-safety'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { IpcChannels, type NavigateTarget, type PathsPayload } from '../shared/ipc'
import type { SetupState, Snapshot } from '../shared/api-types'
import type { AppSettings, WindowBounds } from '../shared/settings'
import { DshManager } from './dsh'
import { desktopState, matchesProfile } from './dsh-runtime'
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
service.acceptHeartbeat = raw => matchesProfile(raw, dsh.environmentMode(), dsh.profileDir())

let windows: WindowManager | null = null
let tray: Tray | null = null
let setupController: SetupController | null = null
let notify: ((title: string, body: string, target?: NavigateTarget) => void) | null = null
let handleSnapshot: SnapshotWatcher | null = null
let pollTimer: NodeJS.Timeout | null = null
let polling = false
let processCheck: { exe: string; at: number; result: Promise<boolean | undefined> } | undefined

function desktopRunning(exe: string) {
  if (!processCheck || processCheck.exe !== exe || Date.now() - processCheck.at > 15000) {
    processCheck = {
      exe, at: Date.now(),
      result: desktopState(exe).then(s => s !== 'absent').catch(() => undefined),
    }
  }
  return processCheck.result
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
    const env = dsh.status()
    const [snapshot, running] = await Promise.all([
      service.snapshot(),
      env.mode === 'desktop' && env.dshExe
        ? desktopRunning(env.dshExe)
        : undefined,
    ])
    return {
      ...snapshot,
      state: snapshot.state as Snapshot['state'],
      dsh: { ...env, desktopRunning: running },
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

  app.whenReady().then(async () => {
    const defaults = defaultSettings(app.getPath('documents'), process.env.DSH_GUI || 'http://127.0.0.1:3080')
    try {
      settings = loadSettings(app.getPath('userData'), defaults)
      applyPaths(settings)
    } catch (error) {
      dialog.showErrorBox('无法读取设置或打开工作区', [
        String(error), join(app.getPath('userData'), 'settings.json'),
        '请检查设置文件和工作区所在磁盘。已停止启动，避免切换到空工作区。',
      ].join('\n'))
      return app.quit()
    }
    try {
      await snapshotNotes(paths)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      logApp('笔记保护检查失败：' + reason)
      const choice = await dialog.showMessageBox({
        type: 'warning',
        message: '笔记保护检查未通过，已暂停自动配置',
        detail: [reason, '笔记目录：' + paths.notesDir, '本机历史副本目录：' + join(paths.userDataDir, 'backups', 'markdown'),
          '建议先退出并检查备份。继续启动将允许自动配置 DSH。'].join('\n'),
        buttons: ['退出', '仍然启动'],
        defaultId: 0,
        cancelId: 0,
      })
      if (choice.response !== 1) return app.quit()
    }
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
