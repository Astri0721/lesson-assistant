import { BrowserWindow, screen, shell } from 'electron'
import { join } from 'node:path'
import { IpcChannels, type NavigateTarget } from '../shared/ipc'
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, type AppSettings, type WindowBounds } from '../shared/settings'

const DEFAULT_WIDTH = 960
const DEFAULT_HEIGHT = 600

export interface WindowManagerOptions {
  iconPath: string
  getSettings: () => AppSettings
  saveWindowBounds: (bounds: WindowBounds) => void
  hasTray: () => boolean
  onFirstCloseHidden?: () => void
  logApp: (message: string) => void
}

interface InitialWindowState {
  bounds: { x?: number; y?: number; width: number; height: number }
  maximized: boolean
}

export class WindowManager {
  private win: BrowserWindow | null = null
  private quitting = false
  private closeHintShown = false
  private saveTimer: NodeJS.Timeout | null = null

  constructor(private readonly options: WindowManagerOptions) {}

  get current(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null
  }

  setQuitting(): void {
    this.quitting = true
    this.flushBounds()
  }

  create(): BrowserWindow {
    const existing = this.current
    if (existing) return existing

    const initial = this.initialWindowState()
    const isMac = process.platform === 'darwin'
    const chrome = isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 13 } }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { color: '#080d0d', symbolColor: '#dce8e0', height: 40 },
        }
    const win = new BrowserWindow({
      x: initial.bounds.x,
      y: initial.bounds.y,
      width: initial.bounds.width,
      height: initial.bounds.height,
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: MIN_WINDOW_HEIGHT,
      show: false,
      title: '课程助手',
      icon: this.options.iconPath,
      autoHideMenuBar: true,
      backgroundColor: '#070b0c',
      ...chrome,
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.mjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })
    this.win = win
    this.hardenWebContents(win)

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return
      if (initial.maximized) win.maximize()
      win.show()
    })
    win.webContents.on('did-fail-load', () => {
      if (!win.isDestroyed() && !win.isVisible()) win.show()
    })

    const scheduleSave = (): void => {
      if (this.saveTimer) clearTimeout(this.saveTimer)
      this.saveTimer = setTimeout(() => this.flushBounds(), 350)
    }
    win.on('resize', scheduleSave)
    win.on('move', scheduleSave)
    win.on('maximize', scheduleSave)
    win.on('unmaximize', scheduleSave)

    win.on('close', (event) => {
      this.flushBounds()
      if (this.quitting || !this.options.hasTray()) return
      event.preventDefault()
      win.hide()
      if (!this.closeHintShown) {
        this.closeHintShown = true
        this.options.onFirstCloseHidden?.()
      }
    })
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })

    if (process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(process.env.ELECTRON_RENDERER_URL)
    } else {
      void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
    }
    return win
  }

  show(): void {
    const win = this.current
    if (!win) {
      this.create()
      return
    }
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  }

  hide(): void {
    this.current?.hide()
  }

  broadcast(channel: string, ...args: unknown[]): void {
    const win = this.current
    if (win) win.webContents.send(channel, ...args)
  }

  sendNavigate(target: NavigateTarget): void {
    this.broadcast(IpcChannels.appNavigate, target)
  }

  flushBounds(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    const win = this.current
    if (!win) return
    const normal = win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds()
    this.options.saveWindowBounds({
      x: normal.x,
      y: normal.y,
      width: Math.max(MIN_WINDOW_WIDTH, normal.width),
      height: Math.max(MIN_WINDOW_HEIGHT, normal.height),
      maximized: win.isMaximized(),
    })
  }

  private initialWindowState(): InitialWindowState {
    const saved = this.options.getSettings().window
    const width = Math.max(MIN_WINDOW_WIDTH, saved?.width ?? DEFAULT_WIDTH)
    const height = Math.max(MIN_WINDOW_HEIGHT, saved?.height ?? DEFAULT_HEIGHT)
    if (!saved || typeof saved.x !== 'number' || typeof saved.y !== 'number') {
      return { bounds: { width, height }, maximized: saved?.maximized ?? false }
    }
    const rect = { x: saved.x, y: saved.y, width, height }
    const visible = screen.getAllDisplays().some((display) => {
      const area = display.workArea
      const overlapX = Math.max(0, Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x))
      const overlapY = Math.max(0, Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y))
      return overlapX >= 100 && overlapY >= 60
    })
    if (!visible) return { bounds: { width, height }, maximized: saved.maximized }
    const area = screen.getDisplayMatching(rect).workArea
    const clampedWidth = Math.min(width, area.width)
    const clampedHeight = Math.min(height, area.height)
    return {
      bounds: {
        x: Math.min(Math.max(saved.x, area.x - clampedWidth + 100), area.x + area.width - 100),
        y: Math.min(Math.max(saved.y, area.y - clampedHeight + 60), area.y + area.height - 60),
        width: clampedWidth,
        height: clampedHeight,
      },
      maximized: saved.maximized,
    }
  }

  private hardenWebContents(win: BrowserWindow): void {
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event, url) => {
      const current = win.webContents.getURL()
      if (url === current) return
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    })
    win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  }
}
