import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanTitle, defaultSelection, ImportService, markImported, type BiliResolver } from './import.service.js'

describe('纯函数', () => {
  it('cleanTitle 剥 P 前缀', () => {
    expect(cleanTitle('P3、牛顿第二定律')).toBe('牛顿第二定律')
    expect(cleanTitle('p12. 导论')).toBe('导论')
    expect(cleanTitle('   ')).toBe('   ')
    expect(cleanTitle('没有前缀')).toBe('没有前缀')
  })

  it('markImported 按归一化标题匹配学科#标题', () => {
    const episodes = [{ index: 1, title: 'P1 牛顿定律' }, { index: 2, title: '电磁感应' }]
    const known = new Set(['物理#牛顿定律'])
    const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()
    const result = markImported(episodes, known, norm)
    expect(result[0].imported).toBe(true)
    expect(result[1].imported).toBe(false)
  })

  it('defaultSelection：multipart 当前分P优先', () => {
    const episodes = [1, 2, 3, 4].map((index) => ({ index, imported: false }))
    expect(defaultSelection(episodes, { kind: 'multipart', currentPage: 3 })).toEqual([3])
  })

  it('defaultSelection：multipart 无当前分P → 前 5 个未导入', () => {
    const episodes = [1, 2, 3, 4, 5, 6, 7].map((index) => ({ index, imported: index === 2 }))
    expect(defaultSelection(episodes, { kind: 'multipart', currentPage: 0 })).toEqual([1, 3, 4, 5, 6])
  })

  it('defaultSelection：single 全部未导入，截断 20', () => {
    const episodes = Array.from({ length: 25 }, (_, i) => ({ index: i + 1, imported: false }))
    expect(defaultSelection(episodes, { kind: 'single' })).toHaveLength(20)
  })
})

function makeService(resolver: BiliResolver) {
  const dir = mkdtempSync(join(tmpdir(), 'course-import-fixture-'))
  const state = {
    paths: {
      manualsDir: join(dir, 'manuals'),
      importJobPath: join(dir, 'import-job.json'),
      importStatusPath: join(dir, 'import-status.json'),
    },
    core: async () => ({
      listNotes: () => [{ subject: '物理', title: '牛顿定律' }],
      noteKey: (subject: string, title: string) => subject + '#' + title,
      normTitle: (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase(),
      readJsonSafe: (file: string, fallback: unknown) => {
        try {
          return JSON.parse(readFileSync(file, 'utf8'))
        } catch {
          return fallback
        }
      },
      atomicWrite: (file: string, content: string) => writeFileSync(file, content, 'utf8'),
    }),
    readEngine: () => ({ heartbeatAt: 0 }),
    engineFresh: () => false,
  }
  return { svc: new ImportService(state as never, resolver), dir }
}

const fakeResolver = (result: unknown): BiliResolver => ({
  resolveInput: async () => result as never,
})

describe('ImportService（stub bili）', () => {
  it('resolve：解析失败原样返回', async () => {
    const { svc } = makeService(fakeResolver({ ok: false, error: '解析失败' }))
    await expect(svc.resolve('bad')).resolves.toEqual({ ok: false, error: '解析失败' })
  })

  it('resolve：标记已导入 + 默认勾选', async () => {
    const { svc } = makeService(
      fakeResolver({
        ok: true,
        source: 'bilibili',
        collection: { title: '合集', kind: 'multipart', count: 2, currentPage: 0 },
        episodes: [
          { index: 1, title: 'P1 牛顿定律', bvid: 'BV1', cid: 11, aid: 101 },
          { index: 2, title: 'P2 电磁感应', bvid: 'BV2', cid: 12, aid: 101 },
        ],
      }),
    )
    const result = await svc.resolve('bv')
    expect(result.ok).toBe(true)
    const episodes = (result as { episodes: Array<{ imported: boolean }> }).episodes
    expect(episodes[0].imported).toBe(true)
    expect(episodes[1].imported).toBe(false)
    expect((result as { defaultSelected: number[] }).defaultSelected).toEqual([2])
    expect((result as { limits: { hardMax: number } }).limits.hardMax).toBe(60)
  })

  it('start：空勾选 → 400', async () => {
    const { svc } = makeService(fakeResolver({ ok: true }))
    await expect(svc.start({ episodes: [] })).rejects.toMatchObject({ response: { ok: false, error: '没有勾选任何一集' } })
  })

  it('start：缺 bvid → 400', async () => {
    const { svc } = makeService(fakeResolver({ ok: true }))
    await expect(svc.start({ episodes: [{ title: '无 bvid' }] })).rejects.toMatchObject({ response: { ok: false, error: '勾选的集缺少 bvid' } })
  })

  it('start：写入 import-job 并返回 job', async () => {
    const { svc, dir } = makeService(fakeResolver({ ok: true }))
    const result = await svc.start({ episodes: [{ index: 1, title: 'P1 牛顿定律', bvid: 'BV1', cid: 11 }] })
    expect(result.ok).toBe(true)
    expect((result as { queued: number }).queued).toBe(1)
    const job = JSON.parse(readFileSync(join(dir, 'import-job.json'), 'utf8')) as { id: string; episodes: Array<{ bvid: string }> }
    expect(job.id).toMatch(/^imp-/)
    expect(job.episodes[0].bvid).toBe('BV1')
  })

  it('cancel：无任务 → 400', async () => {
    const { svc } = makeService(fakeResolver({ ok: true }))
    await expect(svc.cancel()).rejects.toMatchObject({ response: { ok: false, error: '当前没有导入任务' } })
  })

  it('cancel：置 cancel 并落盘', async () => {
    const { svc, dir } = makeService(fakeResolver({ ok: true }))
    writeFileSync(join(dir, 'import-job.json'), JSON.stringify({ id: 'imp-1', cancel: false, episodes: [{ bvid: 'BV1' }] }))
    const result = await svc.cancel()
    expect(result).toEqual({ ok: true, message: '已请求取消：当前这一集处理完就停' })
    const job = JSON.parse(readFileSync(join(dir, 'import-job.json'), 'utf8')) as { cancel: boolean }
    expect(job.cancel).toBe(true)
  })
})
