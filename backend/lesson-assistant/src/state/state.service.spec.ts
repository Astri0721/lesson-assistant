import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, beforeEach } from 'vitest'
import { StateService } from './state.service.js'
import { paths as defaultPaths } from '../core/paths.js'

function makeService(): { svc: StateService; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'course-notes-state-'))
  const paths = {
    ...defaultPaths,
    stateDir: dir,
    controlPath: join(dir, 'app-control.json'),
    enginePath: join(dir, 'engine.json'),
    pollLog: join(dir, 'poll.log'),
    importJobPath: join(dir, 'import-job.json'),
    importStatusPath: join(dir, 'import-status.json'),
  }
  return { svc: new StateService({ paths }), dir }
}

describe('StateService', () => {
  let ctx: { svc: StateService; dir: string }

  beforeEach(async () => {
    ctx = makeService()
    await ctx.svc.prepare()
  })

  it('readControl 无文件时返回默认值', () => {
    const control = ctx.svc.readControl()
    expect(control.enabled).toBe(true)
    expect(control.pollIntervalMs).toBe(15000)
    expect(control.stablePolls).toBe(2)
    expect(control.bridgePollMs).toBe(8000)
    expect(control.serialization).toBe(true)
    expect(control.requests).toEqual([])
  })

  it('writeControl 夹紧参数并落盘，读回一致', () => {
    ctx.svc.writeControl({ pollIntervalMs: 1, stablePolls: 99, enabled: false })
    const control = ctx.svc.readControl()
    expect(control.pollIntervalMs).toBe(5000)
    expect(control.stablePolls).toBe(5)
    expect(control.enabled).toBe(false)
  })

  it('pruneDoneRequests 只回收已执行请求', () => {
    writeFileSync(ctx.dir + '/engine.json', JSON.stringify({ done: ['r1'] }))
    ctx.svc.writeControl({ requests: [{ id: 'r1' }, { id: 'r2' }] })
    const pruned = ctx.svc.pruneDoneRequests()
    expect(pruned.requests).toEqual([{ id: 'r2' }])
  })

  it('engineFresh 判 20 秒心跳', () => {
    expect(ctx.svc.engineFresh({ ts: Date.now() })).toBe(true)
    expect(ctx.svc.engineFresh({ ts: Date.now() - 30000 })).toBe(false)
    expect(ctx.svc.engineFresh(null)).toBe(false)
  })

  it('parsePollLine 解析五种事件行', () => {
    const fg = ctx.svc.parsePollLine('[2026-12-07 21:00:01] fg proc=chrome title="高等数学 第1讲"')
    expect(fg).toMatchObject({ kind: 'fg', proc: 'chrome', title: '高等数学 第1讲' })
    const cls = ctx.svc.parsePollLine('[2026-12-07 21:00:02] classify title="高等数学 第1讲" result={"isCourse":true,"subject":"数学"}')
    expect(cls).toMatchObject({ kind: 'classify', result: { isCourse: true, subject: '数学' } })
    const fetchEvt = ctx.svc.parsePollLine('[2026-12-07 21:00:03] bili content title="高等数学 第1讲" bvid=BV1xx411c7mD danmaku=120 comments=3 transcript=0')
    expect(fetchEvt).toMatchObject({ kind: 'fetch', bvid: 'BV1xx411c7mD', danmaku: 120, comments: 3 })
    const err = ctx.svc.parsePollLine('[2026-12-07 21:00:04] error python-docx 缺失')
    expect(err).toMatchObject({ kind: 'error' })
    expect(ctx.svc.parsePollLine('普通行')).toBeNull()
  })

  it('tailText 只取末尾且不截断半行', () => {
    const file = join(ctx.dir, 'big.log')
    writeFileSync(file, '第一行内容第一行内容第一行内容\n第二行-尾巴\n')
    expect(ctx.svc.tailText(file, 20)).toBe('第二行-尾巴\n')
  })
})
