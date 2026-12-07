import { ExecutionContext } from '@nestjs/common'
import { describe, expect, it } from 'vitest'
import { originAllowed, OriginGuard } from './origin.guard.js'

describe('originAllowed（纯函数）', () => {
  it('无 origin 放行', () => {
    expect(originAllowed(undefined)).toBe(true)
  })
  it('本机 http origin 放行', () => {
    expect(originAllowed('http://127.0.0.1:43131')).toBe(true)
    expect(originAllowed('http://localhost:3080')).toBe(true)
  })
  it('跨站 origin 拒绝', () => {
    expect(originAllowed('http://evil.example.com')).toBe(false)
    expect(originAllowed('https://127.0.0.1:43131')).toBe(false)
    expect(originAllowed('null')).toBe(false)
  })
})

describe('OriginGuard', () => {
  const guard = new OriginGuard()
  const makeContext = (origin: string | undefined): ExecutionContext =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ headers: { origin } }) }),
    }) as unknown as ExecutionContext

  it('无 origin 放行', () => {
    expect(guard.canActivate(makeContext(undefined))).toBe(true)
  })

  it('跨站 origin 抛 403', () => {
    expect(() => guard.canActivate(makeContext('http://evil.example.com'))).toThrow()
    try {
      guard.canActivate(makeContext('http://evil.example.com'))
    } catch (error) {
      expect((error as { getStatus: () => number }).getStatus()).toBe(403)
    }
  })
})
