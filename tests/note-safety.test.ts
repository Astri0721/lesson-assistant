import { describe, expect, it, vi } from 'vitest'
import { apply } from '../plugin/dsh-course-notes/lib/index.js'
import { defaultSettings, loadSettings } from '../src/main/paths'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { snapshotNotes } from '../src/main/note-safety'
import * as core from '../src/shared/notes-core.mjs'

const note = { subject: '数据库', title: '索引', body: '## 索引\n初稿' }
const edited = '---\r\n学科: 数据库\r\n视频: 索引\r\ntags: [复习]\r\n---\r\n[[手写备注]]\r\n'

function vault(cleanup: (fn: () => void) => void) {
  const root = mkdtempSync(join(tmpdir(), 'lesson-vault-'))
  cleanup(() => rmSync(root, { recursive: true, force: true }))
  const notesDir = join(root, '笔记中心')
  const dir = join(notesDir, note.subject)
  mkdirSync(dir, { recursive: true })
  return {
    dir, notesDir, userDataDir: join(root, 'user'), ledgerPath: join(root, 'delivered.json'),
    outputDir: join(root, '知识地图'), manualsDir: join(root, 'manuals'), statePath: join(root, 'state.json'),
  }
}

describe('Obsidian vault protection', () => {
  it('stops on broken settings without replacing the workspace', ({ onTestFinished }) => {
    const view = vault(onTestFinished)
    const file = join(view.dir, 'settings.json')
    for (const bad of ['{', '{}', '{"workspaceDir":null}']) {
      writeFileSync(file, bad)
      expect(() => loadSettings(view.dir, defaultSettings(view.dir))).toThrow()
      expect(readFileSync(file, 'utf8')).toBe(bad)
    }
  })

  it('does not overwrite either collision on bridge startup with a missing ledger', async ({ onTestFinished }) => {
    vi.useFakeTimers()
    onTestFinished(() => vi.useRealTimers())
    const view = vault(onTestFinished)
    core.appendNote(view, note)
    vi.advanceTimersByTime(6000)
    const base = join(view.dir, core.stamp() + '-' + note.title)
    const hash = core.hashNote(note.subject, note.title, note.body).slice(0, 8)
    const files = [base + '.md', base + '-' + hash + '.md']
    for (const file of files) writeFileSync(file, edited)
    apply({ effect: () => {}, get: () => null }, {
      notesDir: view.notesDir, manualsDir: view.manualsDir, stateDir: view.userDataDir, profileDir: view.userDataDir,
    })
    await Promise.resolve()
    for (const file of files) expect(readFileSync(file, 'utf8')).toBe(edited)
    const ledger = core.readLedger(join(view.userDataDir, 'delivered.json'))
    const path = ledger.notes[core.noteKey(note.subject, note.title)].noteFile
    expect(readFileSync(path, 'utf8')).toContain(note.body)
  })

  it('keeps all manual edits and similarly named files during recategorization', async ({ onTestFinished }) => {
    const view = vault(onTestFinished)
    const { noteFile } = core.appendNote(view, note)
    const other = join(view.dir, '索引优化.md')
    const target = join(view.notesDir, '数学')
    mkdirSync(target)
    const occupied = join(target, readdirSync(view.dir)[0])
    for (const file of [noteFile, other, occupied]) writeFileSync(file, edited)
    const result = await core.recategorizeNote(view, { ...note, toSubject: '数学', create: true })
    expect(result.ok).toBe(true)
    for (const file of [noteFile, other, occupied]) expect(readFileSync(file, 'utf8')).toBe(edited)
    expect(readFileSync(result.noteFile, 'utf8')).toContain(note.body)
  })

  it('preserves unrelated files and the externally edited version across import and save', async ({ onTestFinished }) => {
    const view = vault(onTestFinished)
    const original = join(view.dir, '索引.md')
    writeFileSync(original, 'Obsidian')
    const { noteFile } = core.appendNote(view, note)
    writeFileSync(noteFile, edited)
    const save = await core.saveNoteBody(view, { ...note, body: '## 索引\n更新' })
    expect(readFileSync(original, 'utf8')).toBe('Obsidian')
    expect(readFileSync(noteFile, 'utf8')).toBe(edited)
    expect(readFileSync(save.files[1], 'utf8')).toContain('更新')
  })

  it('retains the vault file on delete and recovers the trash snapshot alongside later edits', async ({ onTestFinished }) => {
    const view = vault(onTestFinished)
    const { noteFile } = core.appendNote(view, note)
    writeFileSync(noteFile, edited)
    await core.deleteNote(view, note)
    expect(readFileSync(noteFile, 'utf8')).toBe(edited)
    writeFileSync(noteFile, '更新后的内容')
    await core.restoreNote(view, core.listTrash(view)[0].id)
    expect(readFileSync(noteFile, 'utf8')).toBe('更新后的内容')
    expect(readdirSync(view.dir).map(file => readFileSync(join(view.dir, file), 'utf8'))).toContain(edited)
  })

  it('keeps distinct startup snapshots and detects an empty vault without replacing backups', async ({ onTestFinished }) => {
    const view = vault(onTestFinished)
    expect((await snapshotNotes(view)).count).toBe(0)
    const file = join(view.dir, '自建.MD')
    writeFileSync(file, edited)
    const { root } = await snapshotNotes(view)
    await snapshotNotes(view)
    writeFileSync(file, '下一版')
    await snapshotNotes(view)
    rmSync(file)
    await expect(snapshotNotes(view)).rejects.toThrow('未找到 Markdown')
    const dir = join(root, note.subject)
    const versions = readdirSync(dir).map(hash => readFileSync(join(dir, hash, '自建.MD'), 'utf8'))
    expect(versions.sort()).toEqual([edited, '下一版'].sort())
  })

  it('warns on the first launch with a nonempty ledger and no files', async ({ onTestFinished }) => {
    const view = vault(onTestFinished)
    writeFileSync(view.ledgerPath, JSON.stringify({ notes: { '数据库#索引': {} } }))
    await expect(snapshotNotes(view)).rejects.toThrow('未找到 Markdown')
  })
})
