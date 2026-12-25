import { app, dialog, ipcMain, Notification, shell } from 'electron'
import { join } from 'node:path'
import { desktopState, DshRuntime } from './dsh-runtime'
import type { ConfigSyncResult, Snapshot } from '../shared/api-types'
import {
  IpcChannels,
  type BackupCreateResult,
  type BackupRestoreResult,
  type NavigateTarget,
  type PathsPayload,
} from '../shared/ipc'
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
  parseStudyQuizAnswer,
} from '../shared/ipc-validation'
import { applySettingsPatch, type AppPaths, type AppSettings } from './paths'
import { createWorkspaceBackup, describeBackupManifest, inspectWorkspaceBackup, restoreWorkspaceBackup } from './backup'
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
  afterRestore: () => void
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

  const runtime = new DshRuntime({
    target: () => ({
      mode: dsh.environmentMode(), dshExe: dsh.exe(),
      profileDir: dsh.profileDir(), dshGui: deps.getPaths().dshGui,
    }),
    ready: () => service.engineFresh(service.readEngine()),
    desktop: desktopState,
    launch: exe => shell.openPath(exe),
    openWeb: async url => {
      if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('请设置 HTTP 或 HTTPS 地址')
      await shell.openExternal(url)
    },
    reachable: async url => {
      try {
        const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(1500), redirect: 'manual' })
        return Boolean(response.status)
      } catch { return false }
    },
  })
  ipcMain.handle(IpcChannels.engineStart, () => runtime.request(false))

  ipcMain.handle(IpcChannels.importResolve, (_event, input: unknown) => service.resolveImport(parseSearchInput(input)))
  ipcMain.handle(IpcChannels.importStart, (_event, payload: unknown) =>
    service.startImport(parseImportStartPayload(payload) as unknown as Record<string, unknown>),
  )
  ipcMain.handle(IpcChannels.retryImport, (_event, jobId: unknown, limit: number) => {
    if (!Number.isInteger(limit) || limit < 1 || limit > 60) throw new Error('导入上限无效')
    return service.retryImport(parseId(jobId, '任务 ID'), limit)
  })
  ipcMain.handle(IpcChannels.listTrash, () => service.listTrash())
  ipcMain.handle(IpcChannels.clearTrash, (_event, revisions: unknown) =>
    service.clearTrash(revisions, async count => {
      const options: Electron.MessageBoxOptions = {
        type: 'warning',
        title: '清空笔记回收站',
        message: `永久删除当前工作区的 ${count} 条回收站记录？`,
        detail: '清空后无法从回收站还原。笔记中心的 Markdown 原件、学科手册和备份会保留。',
        buttons: ['取消', '永久清空'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }
      const parent = windows.current
      const answer = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
      return answer.response === 1
    }),
  )
  ipcMain.handle(IpcChannels.restoreNote, (_event, id: unknown) => service.restoreNote(parseId(id, '回收站编号')))
  ipcMain.handle(IpcChannels.studyFromNote, (_event, id: unknown) => studyService.importNote(service.getNote(parseId(id, '笔记编号')).note))
  ipcMain.handle(IpcChannels.studyReference, (_event, id: unknown, questionId: unknown) => studyService.reference(parseId(id, '资料编号'), parseId(questionId, '题号')))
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
  ipcMain.handle(IpcChannels.studyGenerateQuiz, (_event, id: unknown) =>
    studyService.generateQuiz(parseId(id, '资料 id')),
  )
  ipcMain.handle(IpcChannels.studyAnswerQuiz, (_event, id: unknown, questionId: unknown, choice: unknown) => {
    const parsed = parseStudyQuizAnswer(id, questionId, choice)
    return studyService.answerQuiz(parsed.id, parsed.questionId, parsed.choice)
  })
  ipcMain.handle(IpcChannels.studyResetQuiz, (_event, id: unknown) =>
    studyService.resetQuiz(parseId(id, '资料 id')),
  )

  ipcMain.handle(IpcChannels.dshStatus, () => ({ ok: true, status: dsh.status() }))
  ipcMain.handle(IpcChannels.dshRefresh, () => {
    dsh.refreshDetection()
    return { ok: true, status: dsh.status() }
  })
  ipcMain.handle(IpcChannels.dshInstallAll, async () => setup.run(false))
  ipcMain.handle(IpcChannels.dshInstallOne, (_event, key: unknown) => setup.run(false, parsePluginKey(key) as PluginKey))
  ipcMain.handle(IpcChannels.dshRollback, (_event, key: unknown) => setup.run(false, parsePluginKey(key) as PluginKey, true))
  ipcMain.handle(IpcChannels.dshApplyConfig, () => deps.syncProfileConfig() ?? { ok: false, message: '找不到 DSH 配置目录' })
  ipcMain.handle(IpcChannels.dshOpenGui, () => runtime.request(true))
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
      '通知已开启。新笔记、投递结果、批量导入、复习资料整理和复习题生成完成时都会在这里提醒你。',
      { tab: 'overview' },
    )
    return { ok: true, message: '已发送一条测试通知' }
  })

  ipcMain.handle(IpcChannels.backupCreate, async (): Promise<BackupCreateResult> => {
    const parent = windows.current
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const options: Electron.SaveDialogOptions = {
      title: '备份课程助手工作区',
      defaultPath: join(app.getPath('documents'), `课程助手备份-${stamp}.zip`),
      filters: [{ name: '课程助手备份', extensions: ['zip'] }],
    }
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    const target = result.filePath.toLowerCase().endsWith('.zip') ? result.filePath : result.filePath + '.zip'
    try {
      const manifest = createWorkspaceBackup(deps.getPaths(), target, app.getVersion())
      return {
        ok: true,
        path: target,
        files: manifest.totalFiles,
        bytes: manifest.totalBytes,
        message: `已备份 ${manifest.totalFiles} 个文件到 ${target}`,
      }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(IpcChannels.backupRestore, async (): Promise<BackupRestoreResult> => {
    const parent = windows.current
    const options: Electron.OpenDialogOptions = {
      title: '选择课程助手备份文件',
      properties: ['openFile'],
      filters: [{ name: '课程助手备份', extensions: ['zip'] }],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    const file = result.canceled ? '' : result.filePaths[0] ?? ''
    if (!file) return { ok: false, canceled: true }
    let manifest
    try {
      manifest = inspectWorkspaceBackup(file).manifest
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    const messageOptions: Electron.MessageBoxOptions = {
      type: 'warning',
      title: '从备份恢复',
      message: '确定要用这个备份覆盖当前数据吗？',
      detail:
        `备份时间：${new Date(manifest.createdAt).toLocaleString('zh-CN')}\n` +
        `备份内容：${describeBackupManifest(manifest)}\n\n` +
        '会覆盖当前的知识地图、笔记中心、复习资料；恢复前会自动把当前数据另外备份一份。',
      buttons: ['取消', '恢复并覆盖'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }
    const confirm = parent
      ? await dialog.showMessageBox(parent, messageOptions)
      : await dialog.showMessageBox(messageOptions)
    if (confirm.response !== 1) return { ok: false, canceled: true }
    try {
      const outcome = restoreWorkspaceBackup(deps.getPaths(), file, app.getVersion())
      deps.afterRestore()
      return {
        ok: true,
        files: outcome.manifest.totalFiles,
        safetyBackup: outcome.safetyBackup,
        message: `已恢复 ${outcome.manifest.totalFiles} 个文件${outcome.safetyBackup ? '；恢复前的数据已自动另存' : ''}`,
      }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })

}
