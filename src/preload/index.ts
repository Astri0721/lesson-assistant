import { contextBridge, ipcRenderer } from 'electron'

const api = {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (callback: (snapshot: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: unknown): void => callback(snapshot)
    ipcRenderer.on('state:update', listener)
    return () => ipcRenderer.removeListener('state:update', listener)
  },
  getLogs: (kind: string) => ipcRenderer.invoke('logs:get', kind),
  postControl: (patch: Record<string, unknown>) => ipcRenderer.invoke('control:post', patch),
  getNote: (id: string) => ipcRenderer.invoke('note:get', id),
  postNoteAction: (id: string, action: string, extra: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('note:action', id, { action, ...extra }),
  startEngine: () => ipcRenderer.invoke('engine:start'),
  resolveImport: (input: string) => ipcRenderer.invoke('import:resolve', input),
  startImport: (payload: Record<string, unknown>) => ipcRenderer.invoke('import:start', payload),
  cancelImport: () => ipcRenderer.invoke('import:cancel'),
  getDshStatus: () => ipcRenderer.invoke('dsh:status'),
  refreshDsh: () => ipcRenderer.invoke('dsh:refresh'),
  installDshPlugins: () => ipcRenderer.invoke('dsh:install-all'),
  installDshPlugin: (key: string) => ipcRenderer.invoke('dsh:install-one', key),
  applyDshConfig: () => ipcRenderer.invoke('dsh:apply-config'),
  openDshGui: () => ipcRenderer.invoke('dsh:open-gui'),
  restartDsh: () => ipcRenderer.invoke('dsh:restart'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:save', patch),
  pickWorkspace: () => ipcRenderer.invoke('workspace:pick'),
  openWorkspace: () => ipcRenderer.invoke('workspace:open'),
}

contextBridge.exposeInMainWorld('lessonApi', api)

export type LessonApi = typeof api
