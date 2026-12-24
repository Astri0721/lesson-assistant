import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import {
  applySettingsPatch,
  defaultSettings,
  migrateSettings,
  normalizeWindowBounds,
  SETTINGS_SCHEMA_VERSION,
} from '../src/shared/settings'

const defaults = defaultSettings('D:\\Documents')

describe('settings schema migration', () => {
  it('builds v2 defaults with dark compact appearance', () => {
    expect(defaults.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
    expect(defaults.workspaceDir).toBe(join('D:\\Documents', '课程助手'))
    expect(defaults.dshMode).toBe('auto')
    expect(defaults.appearance).toEqual({
      theme: 'dark',
      density: 'compact',
      sidebarCollapsed: false,
      terminalEffects: true,
    })
    expect(defaults.window).toBeNull()
  })

  it('migrates legacy v1 settings without losing user data paths', () => {
    const legacy = {
      workspaceDir: 'E:\\My Lessons',
      dshExe: 'C:\\dsh.exe',
      dshCli: 'C:\\dsh.cmd',
      dshGui: '127.0.0.1:9999/',
      dshProfile: 'work',
      notificationsEnabled: false,
    }
    const { settings, migrated } = migrateSettings(legacy, defaults)
    expect(migrated).toBe(true)
    expect(settings.schemaVersion).toBe(2)
    expect(settings.workspaceDir).toBe('E:\\My Lessons')
    expect(settings.dshGui).toBe('http://127.0.0.1:9999')
    expect(settings.dshProfile).toBe('work')
    expect(settings.dshMode).toBe('auto')
    expect(settings.notificationsEnabled).toBe(false)
    expect(settings.appearance.theme).toBe('dark')
  })

  it('keeps explicit v2 appearance and clears malformed window bounds', () => {
    const { settings, migrated } = migrateSettings(
      {
        ...defaults,
        appearance: { theme: 'light', density: 'comfortable', sidebarCollapsed: true, terminalEffects: false },
        window: { width: 100, height: 100 },
      },
      defaults,
    )
    expect(migrated).toBe(false)
    expect(settings.appearance).toEqual({
      theme: 'light',
      density: 'comfortable',
      sidebarCollapsed: true,
      terminalEffects: false,
    })
    expect(settings.window).toBeNull()
  })
})

describe('settings patches', () => {
  it('merges appearance partially and normalizes window bounds', () => {
    const next = applySettingsPatch(defaults, {
      appearance: { theme: 'light' },
      window: { x: 10.4, y: 20.6, width: 960.2, height: 600.8, maximized: false },
    })
    expect(next.appearance.theme).toBe('light')
    expect(next.appearance.density).toBe('compact')
    expect(next.window).toEqual({ x: 10, y: 21, width: 960, height: 601, maximized: false })
  })

  it('rejects windows smaller than the supported minimum', () => {
    expect(normalizeWindowBounds({ width: 799, height: 520, maximized: false })).toBeNull()
    expect(normalizeWindowBounds({ width: 800, height: 520, maximized: true })).toEqual({
      width: 800,
      height: 520,
      maximized: true,
    })
  })
})
