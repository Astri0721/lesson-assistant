import * as core from '../src/shared/notes-core.mjs'
import { StudyService } from '../src/main/study'
import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

describe('clear note trash', () => {
  function fixture(cleanup: (fn: () => void) => void) {
    const temp = tempPaths()
    cleanup(temp.cleanup)
    const { paths } = temp
    const service = new LessonService(paths)
    const dir = join(dirname(paths.statePath), 'note-trash')
    const put = (name: string, title: string) =>
      core.atomicWrite(join(dir, name), JSON.stringify({ subject: '数学', block: { title, body: '## ' + title } }))
    const revisions = () => service.listTrash().items.map(item => item.revision)
    return { paths, service, dir, put, revisions }
  }

  it('does nothing on empty, canceled or stale requests', async ({ onTestFinished }) => {
    const { service, put, revisions } = fixture(onTestFinished)
    const cancel = vi.fn(async (_count: number) => false)
    await service.clearTrash([], cancel)
    expect(cancel).not.toHaveBeenCalled()
    put('1.json', '一')
    const before = revisions()
    expect((await service.clearTrash(before, cancel)).canceled).toBe(true)
    expect(cancel).toHaveBeenCalledWith(1)
    put('2.json', '二')
    await expect(service.clearTrash(before, cancel)).rejects.toThrow('已变化')
    await expect(service.clearTrash(['../1', '../2'], cancel)).rejects.toThrow('已变化')
    expect(revisions()).toHaveLength(2)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('removes only confirmed snapshots, preserves replaced and new records, and allows retry', async ({ onTestFinished }) => {
    const { service, put, revisions, dir, paths } = fixture(onTestFinished)
    put('1.json', '一')
    put('2.json', '二')
    const protectedFiles = [join(paths.notesDir, '数学', '一.md'), join(paths.manualsDir, '数学.md'),
      paths.ledgerPath, paths.statePath, join(paths.userDataDir, 'backups', 'test.zip'),
      join(dir, 'other.json'), join(dir, '3.json'), join(dir, 'nested', '4.json')]
    for (const path of protectedFiles) core.atomicWrite(path, '原件')
    const outcome = await service.clearTrash(revisions(), async count => {
      expect(count).toBe(2)
      put('2.json', '被替换')
      put('5.json', '新加入')
      return true
    })
    expect(outcome).toEqual({ canceled: false, removed: 1, failed: ['2'] })
    expect(service.listTrash().items.map(item => item.title)).toEqual(['新加入', '被替换'])
    expect((await service.clearTrash(revisions(), async () => true)).removed).toBe(2)
    expect(service.listTrash()).toEqual({ items: [], skipped: 1 })
    for (const path of protectedFiles) expect(readFileSync(path, 'utf8')).toBe('原件')
  })

  it('keeps invalid records out of both restore and clear', async ({ onTestFinished }) => {
    const { service, dir, put, revisions } = fixture(onTestFinished)
    put('1.json', '一')
    const invalid = JSON.stringify({ subject: '..', block: { title: '二', body: '正文' } })
    writeFileSync(join(dir, '2.json'), invalid)
    expect(service.listTrash().skipped).toBe(1)
    await expect(core.restoreNote(service.noteView(), '2')).rejects.toThrow('损坏')
    expect((await service.clearTrash(revisions(), async () => true)).removed).toBe(1)
    expect(readFileSync(join(dir, '2.json'), 'utf8')).toBe(invalid)
  })

  it('aborts if the workspace changes during confirmation', async ({ onTestFinished }) => {
    const first = fixture(onTestFinished)
    const second = fixture(onTestFinished)
    first.put('1.json', '同名')
    second.put('1.json', '同名')
    await expect(first.service.clearTrash(first.revisions(), async () => {
      first.service.updatePaths(second.paths)
      return true
    })).rejects.toThrow('工作区已切换')
    first.service.updatePaths(first.paths)
    expect(first.revisions()).toHaveLength(1)
    expect(second.revisions()).toHaveLength(1)
  })

  it('rejects a redirected trash directory', ({ onTestFinished }) => {
    const { paths, service, dir } = fixture(onTestFinished)
    mkdirSync(dirname(dir), { recursive: true })
    symlinkSync(paths.stateDir, dir, 'junction')
    expect(() => service.listTrash()).toThrow('目录异常')
  })
})

it('deduplicates saved note snapshots by source and content', () => {
  const { paths, cleanup } = tempPaths()
  try {
    const service = new StudyService(paths)
    vi.spyOn(service as any, 'drain').mockResolvedValue(undefined)
    const note = { id: '科#题', title: '题', subject: '科', body: '内容', hash: 'abc' }
    const first = service.importNote(note)
    expect(service.importNote(note)).toEqual({ id: first.id, duplicate: true })
    expect(service.importNote({ ...note, hash: 'updated', body: '更新' }).id).not.toBe(first.id)
  } finally { cleanup() }
})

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

  it('rejects over-limit imports instead of silently truncating', () => {
    const { paths, cleanup } = tempPaths()
    try {
      const service = new LessonService(paths)
      const episodes = [
        { index: 1, title: '一', bvid: 'BV1' },
        { index: 2, title: '二', bvid: 'BV2' },
        { index: 3, title: '三', bvid: 'BV3' },
      ]
      expect(() => service.startImport({ episodes, maxEpisodes: 2 })).toThrow('本次最多导入 2 集，你勾选了 3 集')
      expect(() => service.startImport({ episodes, maxEpisodes: 2, autoDeliver: true })).toThrow('本次最多导入')
    } finally {
      cleanup()
    }
  })

  it('rejects a second import while the current job is active', () => {
    const { paths, cleanup } = tempPaths()
    try {
      const service = new LessonService(paths)
      const episodes = [{ index: 1, title: '一', bvid: 'BV1' }]
      const first = service.startImport({ episodes, maxEpisodes: 5 })
      expect(first.queued).toBe(1)
      expect(() => service.startImport({ episodes, maxEpisodes: 5 })).toThrow('已有导入任务')
      const job = JSON.parse(readFileSync(paths.importJobPath, 'utf8'))
      expect(job.episodes).toHaveLength(1)
      // 任务完成后允许再次导入
      writeFileSync(
        paths.importStatusPath,
        JSON.stringify({ jobId: job.id, state: 'done', done: 1, total: 1, results: [], updatedAt: Date.now() }),
        'utf8',
      )
      expect(service.startImport({ episodes, maxEpisodes: 5 }).queued).toBe(1)
    } finally {
      cleanup()
    }
  })

  it('counts failed import results across the whole job', () => {
    const { paths, cleanup } = tempPaths()
    try {
      const service = new LessonService(paths)
      const episodes = Array.from({ length: 25 }, (_, i) => ({ index: i + 1, title: '第' + (i + 1) + '集', bvid: 'BV' + i }))
      const job = { id: 'imp-errors', createdAt: Date.now(), cancel: false, episodes, options: {}, collection: { title: 't', kind: 'multipart' } }
      const results = Array.from({ length: 25 }, (_, i) => {
        if (i < 4) return { index: i + 1, title: '第' + (i + 1) + '集', ok: false, message: '失败', ms: 1 }
        if (i < 6) return { index: i + 1, title: '第' + (i + 1) + '集', ok: false, skipped: true, message: '跳过', ms: 1 }
        return { index: i + 1, title: '第' + (i + 1) + '集', ok: true, subject: '学科', ms: 1 }
      })
      writeFileSync(paths.importJobPath, JSON.stringify(job), 'utf8')
      writeFileSync(
        paths.importStatusPath,
        JSON.stringify({ jobId: job.id, state: 'done', done: 25, total: 25, results, updatedAt: Date.now() }),
        'utf8',
      )
      const summary = service.importSummary()
      expect(summary.errors).toBe(4)
      expect(summary.results).toHaveLength(20)
      expect(() => service.retryImport('old', 20)).toThrow('已更换')
      expect(() => service.retryImport(job.id, 20)).toThrow('原分集')
      job.episodes = episodes.map(ep => ({ ...ep, cid: ep.index + 100 }))
      writeFileSync(paths.importJobPath, JSON.stringify(job))
      expect(() => service.retryImport(job.id, 2)).toThrow('最多')
      expect(service.retryImport(job.id, 20).queued).toBe(4)
      const next = JSON.parse(readFileSync(paths.importJobPath, 'utf8'))
      expect(next.episodes.map((ep: { cid: number }) => ep.cid)).toEqual([101, 102, 103, 104])
      expect(() => service.retryImport(job.id, 20)).toThrow('已更换')
    } finally {
      cleanup()
    }
  })

  it('does not queue the same redeliver request twice', async () => {
    const { paths, cleanup } = tempPaths()
    try {
      const service = new LessonService(paths)
      mkdirSync(paths.manualsDir, { recursive: true })
      writeFileSync(join(paths.manualsDir, '测试学科.md'), '# 测试学科 学习手册\n\n---\n\n## 测试笔记\n正文\n', 'utf8')
      const id = '测试学科#测试笔记'
      const first = await service.noteAction(id, { action: 'redeliver' })
      expect(first.queued).toBe(true)
      expect(first.duplicate).toBeUndefined()
      const second = await service.noteAction(id, { action: 'redeliver' })
      expect(second.duplicate).toBe(true)
      expect(service.readControl().requests).toHaveLength(1)
    } finally {
      cleanup()
    }
  })
})

it('only links the matching course when its title is unique', () => {
  const { paths, cleanup } = tempPaths()
  try {
    const service = new LessonService(paths)
    const events = [{ kind: 'browser', title: '课', at: new Date().toISOString() }]
    const note = { title: '课', subject: '数学', id: 'A', chars: 5, status: '', sessionId: '' }
    expect(service.pipelineView(events, [note]).noteId).toBe('A')
    expect(service.pipelineView(events, [note, { ...note, id: 'B' }]).noteId).toBeUndefined()
  } finally { cleanup() }
})

it('restores deleted notes and delivery state without overwriting a conflict', async () => {
  const { paths, cleanup } = tempPaths()
  try {
    const view = new LessonService(paths).noteView()
    const note = { subject: '数学', title: '函数', body: '## 函数\n正文' }
    core.appendNote(view, note)
    const ledger = core.readLedger(view.ledgerPath)
    ledger.notes['数学#函数'] = { status: 'delivered' }
    core.writeLedger(view.ledgerPath, ledger)
    await core.deleteNote(view, note)
    const [item] = core.listTrash(view)
    expect(core.listNotes(view.manualsDir)).toHaveLength(0)
    await core.restoreNote(view, item.id)
    expect(core.listNotes(view.manualsDir)[0].body).toContain('正文')
    expect(core.readLedger(view.ledgerPath).notes['数学#函数'].status).toBe('delivered')
    expect(core.listTrash(view)).toHaveLength(0)
    await core.deleteNote(view, note)
    core.appendNote(view, note)
    await expect(core.restoreNote(view, core.listTrash(view)[0].id)).rejects.toThrow('同名')
  } finally { cleanup() }
})
