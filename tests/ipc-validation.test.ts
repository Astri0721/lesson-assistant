import { describe, expect, it } from 'vitest'
import {
  IpcValidationError,
  parseControlPatch,
  parseId,
  parsePluginKey,
  parseSettingsPatch,
  parseStudyImportFiles,
  parseStudyImportImage,
} from '../src/shared/ipc-validation'

describe('IPC validation', () => {
  it('accepts partial appearance and window patches', () => {
    const patch = parseSettingsPatch({
      appearance: { theme: 'light', density: 'comfortable' },
      window: { x: 12.6, y: 8.2, width: 960, height: 540, maximized: false },
    })
    expect(patch.appearance).toEqual({ theme: 'light', density: 'comfortable' })
    expect(patch.window).toEqual({ x: 13, y: 8, width: 960, height: 540, maximized: false })
  })

  it('rejects malformed settings, unknown plugins and tiny windows', () => {
    expect(() => parseSettingsPatch({})).toThrow(IpcValidationError)
    expect(() => parseSettingsPatch({ appearance: { theme: 'pink' } })).toThrow(IpcValidationError)
    expect(() => parseSettingsPatch({ window: { width: 799, height: 520 } })).toThrow(IpcValidationError)
    expect(() => parsePluginKey('memory-evolve ')).toThrow(IpcValidationError)
  })

  it('validates control ranges and note-safe ids', () => {
    expect(parseControlPatch({ enabled: false, pollIntervalMs: 15000, stablePolls: 2 })).toEqual({
      enabled: false,
      pollIntervalMs: 15000,
      stablePolls: 2,
    })
    expect(() => parseControlPatch({ pollIntervalMs: 999 })).toThrow(IpcValidationError)
    expect(() => parseControlPatch({ unknown: true })).toThrow(IpcValidationError)
    expect(parseId('note-2026-001')).toBe('note-2026-001')
    expect(() => parseId('note\n001')).toThrow(IpcValidationError)
  })

  it('validates study file and image imports', () => {
    expect(parseStudyImportFiles({ files: ['C:\\讲义\\第1章.pdf'], subject: '  高数 ' })).toEqual({
      files: ['C:\\讲义\\第1章.pdf'],
      subject: '高数',
    })
    expect(() => parseStudyImportFiles({ files: [], subject: '' })).toThrow(IpcValidationError)
    expect(parseStudyImportImage({ dataUrl: 'data:image/png;base64,AAAA', subject: '' }).subject).toBe('未分类')
    expect(() => parseStudyImportImage({ dataUrl: 'data:text/plain;base64,AAAA' })).toThrow(IpcValidationError)
  })
})
