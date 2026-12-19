import { Menu, Tray } from 'electron'

export interface TrayOptions {
  iconPath: string
  showWindow: () => void
  hideWindow: () => void
  quit: () => void
  logApp: (message: string) => void
}

export function createTray(options: TrayOptions): Tray | null {
  try {
    const tray = new Tray(options.iconPath)
    tray.setToolTip('课程助手')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开课程助手', click: () => options.showWindow() },
        { label: '隐藏窗口', click: () => options.hideWindow() },
        { type: 'separator' },
        {
          label: '退出课程助手',
          click: () => options.quit(),
        },
      ]),
    )
    tray.on('click', () => options.showWindow())
    tray.on('double-click', () => options.showWindow())
    return tray
  } catch (error) {
    options.logApp('创建托盘失败：' + (error instanceof Error ? error.message : String(error)))
    return null
  }
}
