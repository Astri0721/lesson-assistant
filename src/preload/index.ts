import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IpcChannels, type LessonIpcApi, type NavigateTarget } from '../shared/ipc'

const api: LessonIpcApi = {
  getState: () => ipcRenderer.invoke(IpcChannels.stateGet),
  onState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: Parameters<typeof callback>[0]): void => callback(snapshot)
    ipcRenderer.on(IpcChannels.stateUpdate, listener)
    return () => ipcRenderer.removeListener(IpcChannels.stateUpdate, listener)
  },
  onNavigate: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, target: NavigateTarget): void => callback(target)
    ipcRenderer.on(IpcChannels.appNavigate, listener)
    return () => ipcRenderer.removeListener(IpcChannels.appNavigate, listener)
  },
  getLogs: (kind) => ipcRenderer.invoke(IpcChannels.logsGet, kind),
  postControl: (patch) => ipcRenderer.invoke(IpcChannels.controlPost, patch),
  getNote: (id) => ipcRenderer.invoke(IpcChannels.noteGet, id),
  postNoteAction: (id, action, extra = {}) => ipcRenderer.invoke(IpcChannels.noteAction, id, { ...extra, action }),
  startEngine: () => ipcRenderer.invoke(IpcChannels.engineStart),
  resolveImport: (input) => ipcRenderer.invoke(IpcChannels.importResolve, input),
  startImport: (payload) => ipcRenderer.invoke(IpcChannels.importStart, payload),
  retryImport: (jobId, limit) => ipcRenderer.invoke(IpcChannels.retryImport, jobId, limit),
  listTrash: () => ipcRenderer.invoke(IpcChannels.listTrash),
  clearTrash: (revisions) => ipcRenderer.invoke(IpcChannels.clearTrash, revisions),
  restoreNote: (id) => ipcRenderer.invoke(IpcChannels.restoreNote, id),
  studyFromNote: (id) => ipcRenderer.invoke(IpcChannels.studyFromNote, id),
  studyReference: (id, questionId) => ipcRenderer.invoke(IpcChannels.studyReference, id, questionId),
  cancelImport: () => ipcRenderer.invoke(IpcChannels.importCancel),
  getDshStatus: () => ipcRenderer.invoke(IpcChannels.dshStatus),
  refreshDsh: () => ipcRenderer.invoke(IpcChannels.dshRefresh),
  installDshPlugins: () => ipcRenderer.invoke(IpcChannels.dshInstallAll),
  installDshPlugin: (key) => ipcRenderer.invoke(IpcChannels.dshInstallOne, key),
  rollbackDshPlugin: (key) => ipcRenderer.invoke(IpcChannels.dshRollback, key),
  applyDshConfig: () => ipcRenderer.invoke(IpcChannels.dshApplyConfig),
  openDshGui: () => ipcRenderer.invoke(IpcChannels.dshOpenGui),
  restartDsh: () => ipcRenderer.invoke(IpcChannels.dshRestart),
  getSettings: () => ipcRenderer.invoke(IpcChannels.settingsGet),
  saveSettings: (patch) => ipcRenderer.invoke(IpcChannels.settingsSave, patch),
  pickWorkspace: () => ipcRenderer.invoke(IpcChannels.workspacePick),
  openWorkspace: () => ipcRenderer.invoke(IpcChannels.workspaceOpen),
  testNotification: () => ipcRenderer.invoke(IpcChannels.notificationsTest),
  pickStudyFiles: () => ipcRenderer.invoke(IpcChannels.studyPickFiles),
  importStudyFiles: (payload) => ipcRenderer.invoke(IpcChannels.studyImport, payload),
  importStudyImage: (payload) => ipcRenderer.invoke(IpcChannels.studyImportImage, payload),
  getStudyDetail: (id) => ipcRenderer.invoke(IpcChannels.studyDetail, id),
  retryStudy: (id) => ipcRenderer.invoke(IpcChannels.studyRetry, id),
  generateStudyQuiz: (id) => ipcRenderer.invoke(IpcChannels.studyGenerateQuiz, id),
  answerStudyQuiz: (id, questionId, choice) => ipcRenderer.invoke(IpcChannels.studyAnswerQuiz, id, questionId, choice),
  resetStudyQuiz: (id) => ipcRenderer.invoke(IpcChannels.studyResetQuiz, id),
  createBackup: () => ipcRenderer.invoke(IpcChannels.backupCreate),
  restoreBackup: () => ipcRenderer.invoke(IpcChannels.backupRestore),
  getPathForFile: (file) => webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]),
}

contextBridge.exposeInMainWorld('lessonApi', api)

export type LessonApi = typeof api
