import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPaths, defaultSettings } from '../src/main/paths'
import {
  LessonService,
  cleanTitle,
  defaultSelection,
  markImported,
} from '../src/main/service'

function tempPaths() {
  const root = mkdtempSync(join(tmpdir(), 'lesson-test-'))
  const userDataDir = join(root, 'userData')
  const settings = defaultSettings(root)
  const paths = buildPaths(userDataDir, settings, {
    foregroundScript: join(root, 'poll-fg.ps1'),
    pluginSourceDir: join(root, 'plugin'),
  })
  mkdirSync(paths.stateDir, { recursive: true })
  return { root, paths, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

function normTitle(title: string): string {
  return title.replace(/\s+/g, '')
}

describe('service helpers', () => {
  it('cleans multipart prefixes from episode titles', () => {
    expect(cleanTitle('P01 课程介绍')).toBe('课程介绍')
    expect(cleanTitle('p3. 环境搭建')).toBe('环境搭建')
    expect(cleanTitle('  普通标题  ')).toBe('普通标题')
    expect(cleanTitle('P12')).toBe('P12')
  })

  it('marks already imported episodes with normalized titles', () => {
    const episodes = [
      { index: 1, title: '第 1 集 开场' },
      { index: 2, title: '第 2 集 环境' },
    ]
    const marked = markImported(episodes, ['学科#第1集开场'], normTitle)
    expect(marked.map((e) => e.imported)).toEqual([true, false])
    expect(marked[1]?.title).toBe('第 2 集 环境')
  })

  it('defaults multipart selection to the current episode', () => {
    const episodes = [
      { index: 1, imported: false },
      { index: 2, imported: false },
      { index: 3, imported: false },
    ]
    expect(defaultSelection(episodes, { kind: 'multipart', currentPage: 2 })).toEqual([2])
    expect(defaultSelection([{ index: 1, imported: true }], { kind: 'multipart', currentPage: 1 })).toEqual([1])
    expect(defaultSelection(episodes, { kind: 'multipart', currentPage: 99 })).toEqual([1, 2, 3])
  })

  it('limits single-video import selection to unimported episodes', () => {
    const episodes = [
      { index: 1, imported: true },
      { index: 2, imported: false },
      { index: 3, imported: false },
    ]
    expect(defaultSelection(episodes, undefined, 1)).toEqual([2])
    expect(defaultSelection(episodes, undefined, 5)).toEqual([2, 3])
  })

  it('parses poll log lines and unquotes titles', () => {
    const { paths, cleanup } = tempPaths()
    try {
      const service = new LessonService(paths)
      expect(service.parsePollLine('[2026-12-18T10:00:00+08:00] fg proc=chrome title="\\"课程\\" 第一集"')).toEqual({
        at: '2026-12-18T10:00:00+08:00',
        kind: 'fg',
        proc: 'chrome',
        title: '"课程" 第一集',
      })
      expect(service.parsePollLine('[2026-12-18T10:00:00+08:00] error something failed')).toEqual({
        at: '2026-12-18T10:00:00+08:00',
        kind: 'error',
        message: 'error something failed',
      })
      expect(service.parsePollLine('not a poll line')).toBeNull()
    } finally {
      cleanup()
    }
  })

  it('clamps control values and writes valid JSON', () => {
    const { paths, cleanup } = tempPaths()
    try {
      const service = new LessonService(paths)
      const written = service.writeControl({ pollIntervalMs: 1, stablePolls: 99, deliverEnabled: false })
      expect(written.pollIntervalMs).toBe(5000)
      expect(written.stablePolls).toBe(5)
      expect(written.deliverEnabled).toBe(false)
      expect(service.readControl().pollIntervalMs).toBe(5000)
    } finally {
      cleanup()
    }
  })
})
