import { dialog, ipcMain, Notification, shell } from 'electron'
import type { ConfigSyncResult, Snapshot } from '../shared/api-types'
import { IpcChannels, type NavigateTarget, type PathsPayload } from '../shared/ipc'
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
import { applySettingsPatch, type AppPaths, type AppSettings } from './paths'
import type { DshManager, PluginKey } from './dsh'
import type { LessonService } from './service'
import type { SetupController } from './setup'
import type { StudyService } from './study'
import type { WindowManager } from './window'

export interface IpcDependencies {
  service: LessonService
  studyService: StudyService
  dsh: DshManager
  setup: SetupController
  windows: WindowManager
  getSettings: () => AppSettings
  getPaths: () => AppPaths
  getSnapshot: () => Promise<Snapshot>
  pushNotification: (title: string, body: string, target?: NavigateTarget) => void
  applySettingsAndPersist: (next: AppSettings) => void
  syncProfileConfig: () => ConfigSyncResult | null
  pathsForRenderer: () => PathsPayload
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const { service, studyService, dsh, setup, windows } = deps

  ipcMain.handle(IpcChannels.stateGet, () => deps.getSnapshot())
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
    const exe = dsh.exe() ?? deps.getPaths().dshExe
    if (exe) deps.getPaths().dshExe = exe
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
    const parent = windows.current
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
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
  ipcMain.handle(IpcChannels.dshInstallAll, async () => setup.run(false))
  ipcMain.handle(IpcChannels.dshInstallOne, (_event, key: unknown) => dsh.installOne(parsePluginKey(key) as PluginKey))
  ipcMain.handle(IpcChannels.dshApplyConfig, () => deps.syncProfileConfig() ?? { ok: false, message: '找不到 DSH 配置目录' })
  ipcMain.handle(IpcChannels.dshOpenGui, async () => {
    try {
      await shell.openExternal(deps.getPaths().dshGui)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle(IpcChannels.dshRestart, () => setup.restartDsh())

  ipcMain.handle(IpcChannels.settingsGet, () => ({
    ok: true,
    settings: deps.getSettings(),
    paths: deps.pathsForRenderer(),
  }))
  ipcMain.handle(IpcChannels.settingsSave, (_event, rawPatch: unknown) => {
    const next = applySettingsPatch(deps.getSettings(), parseSettingsPatch(rawPatch))
    deps.applySettingsAndPersist(next)
    const config = deps.syncProfileConfig()
    return { ok: true, settings: deps.getSettings(), paths: deps.pathsForRenderer(), config }
  })

  ipcMain.handle(IpcChannels.workspacePick, async () => {
    const options: Electron.OpenDialogOptions = {
      title: '选择课程助手工作区',
      properties: ['openDirectory', 'createDirectory'],
    }
    const parent = windows.current
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true }
    const dir = result.filePaths[0] as string
    const next = applySettingsPatch(deps.getSettings(), { workspaceDir: dir })
    deps.applySettingsAndPersist(next)
    const config = deps.syncProfileConfig()
    return { ok: true, workspaceDir: dir, paths: deps.pathsForRenderer(), config }
  })

  ipcMain.handle(IpcChannels.workspaceOpen, async () => {
    const error = await shell.openPath(deps.getPaths().workspace)
    return error ? { ok: false, error } : { ok: true }
  })

  ipcMain.handle(IpcChannels.notificationsTest, () => {
    if (!Notification.isSupported()) return { ok: false, message: '当前系统不支持桌面通知' }
    if (!deps.getSettings().notificationsEnabled) return { ok: false, message: '桌面通知已在设置中关闭' }
    deps.pushNotification(
      '课程助手',
      '通知已开启。新笔记、投递结果、批量导入和复习资料整理完成时都会在这里提醒你。',
      { tab: 'overview' },
    )
    return { ok: true, message: '已发送一条测试通知' }
  })

}
