import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { paths as defaultPaths } from '../core/paths.js'
import { StateService } from '../state/state.service.js'
import { NotesService } from './notes.service.js'

function makeFixture(): { svc: StateService; notes: NotesService; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'course-notes-fixture-'))
  const manualsDir = join(dir, '知识地图', '.state', 'manuals')
  const notesDir = join(dir, '笔记中心')
  mkdirSync(manualsDir, { recursive: true })
  mkdirSync(notesDir, { recursive: true })
  mkdirSync(join(dir, '.state'), { recursive: true })
  mkdirSync(join(dir, '知识地图', '.state'), { recursive: true })
  // 一份最小手册：学科「物理」含一篇「牛顿定律」
  writeFileSync(join(manualsDir, '物理.md'), `# 物理 学习手册

<!-- OVERVIEW_START -->
## 学科总览
<!-- OVERVIEW_END -->

---

## 牛顿定律
F=ma。
`)
  writeFileSync(join(dir, '知识地图', '.state', 'state.json'), JSON.stringify({ subjects: { 物理: { videos: ['牛顿定律'] } } }))
  writeFileSync(join(dir, '.state', 'delivered.json'), JSON.stringify({ primed: true, notes: { '物理#牛顿定律': { status: 'delivered' } } }))
  const paths = {
    ...defaultPaths,
    workspace: dir,
    outputDir: join(dir, '知识地图'),
    manualsDir,
    notesDir,
    statePath: join(dir, '知识地图', '.state', 'state.json'),
    ledgerPath: join(dir, '.state', 'delivered.json'),
    stateDir: join(dir, '.state'),
    controlPath: join(dir, '.state', 'app-control.json'),
    enginePath: join(dir, '.state', 'engine.json'),
    importJobPath: join(dir, '.state', 'import-job.json'),
    importStatusPath: join(dir, '.state', 'import-status.json'),
  }
  const svc = new StateService({ paths, python: null, md2docx: null })
  return { svc, notes: new NotesService(svc), dir }
}

describe('NotesService（真实 notes-core 集成）', () => {
  let ctx: { svc: StateService; notes: NotesService; dir: string }

  beforeEach(async () => {
    ctx = makeFixture()
    await ctx.svc.prepare()
  })

  it('get 按 id（学科#归一化标题）取笔记', async () => {
    const result = await ctx.notes.get('物理#牛顿定律')
    expect(result.ok).toBe(true)
    expect((result.note as { subject: string }).subject).toBe('物理')
  })

  it('get 不存在的 id 抛 404', async () => {
    await expect(ctx.notes.get('物理#不存在')).rejects.toMatchObject({ response: { ok: false, error: '笔记不存在' } })
  })

  it('edit 更新手册与笔记中心文件', async () => {
    const result = await ctx.notes.perform('物理#牛顿定律', { action: 'edit', body: '## 牛顿定律\nF=ma，修订版。' })
    expect(result.ok).toBe(true)
    const manual = readFileSync(join(ctx.dir, '知识地图', '.state', 'manuals', '物理.md'), 'utf8')
    expect(manual).toContain('修订版')
    const noteFile = (result as { files: string[] }).files[1] as string
    expect(readFileSync(noteFile, 'utf8')).toContain('修订版')
  })

  it('edit 正文不以 ## 开头 → 400', async () => {
    await expect(ctx.notes.perform('物理#牛顿定律', { action: 'edit', body: '没有标题' })).rejects.toMatchObject({
      response: { ok: false },
    })
  })

  it('recategorize 先写目标手册再清源手册（铁律）', async () => {
    const result = await ctx.notes.perform('物理#牛顿定律', { action: 'recategorize', subject: '数学', create: true })
    expect(result.ok).toBe(true)
    const target = readFileSync(join(ctx.dir, '知识地图', '.state', 'manuals', '数学.md'), 'utf8')
    const source = readFileSync(join(ctx.dir, '知识地图', '.state', 'manuals', '物理.md'), 'utf8')
    expect(target).toContain('牛顿定律')
    expect(source).not.toContain('牛顿定律')
    const state = JSON.parse(readFileSync(join(ctx.dir, '知识地图', '.state', 'state.json'), 'utf8')) as { subjects: Record<string, { videos: string[] }> }
    expect(state.subjects['数学']).toBeDefined()
    expect(state.subjects['物理']).toBeUndefined()
  })

  it('recategorize 目标已存在同名笔记 → 400', async () => {
    writeFileSync(join(ctx.dir, '知识地图', '.state', 'manuals', '数学.md'), `# 数学 学习手册

---

## 牛顿定律
老内容。
`)
    writeFileSync(join(ctx.dir, '知识地图', '.state', 'state.json'), JSON.stringify({ subjects: { 物理: { videos: ['牛顿定律'] }, 数学: { videos: ['牛顿定律'] } } }))
    await expect(ctx.notes.perform('物理#牛顿定律', { action: 'recategorize', subject: '数学' })).rejects.toMatchObject({
      response: { ok: false },
    })
  })

  it('delete 删除手册块并清台账', async () => {
    const result = await ctx.notes.perform('物理#牛顿定律', { action: 'delete' })
    expect(result.ok).toBe(true)
    const manual = readFileSync(join(ctx.dir, '知识地图', '.state', 'manuals', '物理.md'), 'utf8')
    expect(manual).not.toContain('牛顿定律')
    const ledger = JSON.parse(readFileSync(join(ctx.dir, '.state', 'delivered.json'), 'utf8')) as { notes: Record<string, unknown> }
    expect(ledger.notes['物理#牛顿定律']).toBeUndefined()
  })

  it('redeliver 写入请求队列', async () => {
    const result = await ctx.notes.perform('物理#牛顿定律', { action: 'redeliver' })
    expect(result.ok).toBe(true)
    expect((result as { queued: boolean }).queued).toBe(true)
    const control = JSON.parse(readFileSync(join(ctx.dir, '.state', 'app-control.json'), 'utf8')) as { requests: Array<{ type: string; subject: string }> }
    expect(control.requests.some((r) => r.type === 'redeliver' && r.subject === '物理')).toBe(true)
  })

  it('未知 action → 400', async () => {
    await expect(ctx.notes.perform('物理#牛顿定律', { action: 'nope' })).rejects.toMatchObject({ response: { ok: false } })
  })
})
