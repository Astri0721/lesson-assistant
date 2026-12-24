import { afterEach, describe, expect, it, vi } from 'vitest'
import { DshRuntime, matchesProfile, type DesktopState } from '../src/main/dsh-runtime'

function fixture(mode: 'web' | 'desktop' | 'choose' = 'desktop', state: DesktopState = 'absent') {
  const target = { mode, profileDir: 'desktop', dshExe: 'Desktop.exe', dshGui: 'http://localhost:4999/test' }
  const actions = {
    target: () => target,
    desktop: vi.fn(async (_exe: string, focus?: boolean): Promise<DesktopState> => focus && state === 'running' ? 'focused' : state),
    launch: vi.fn(async () => ''), ready: vi.fn(() => false),
    openWeb: vi.fn(async () => {}), reachable: vi.fn(async () => true),
  }
  return { target, actions, runtime: new DshRuntime(actions) }
}

afterEach(() => vi.useRealTimers())

describe('DSH actions', () => {
  it('only trusts the selected profile', () => {
    expect(matchesProfile({ profileDir: 'web' }, 'desktop', 'desktop')).toBe(false)
    expect(matchesProfile({ profileDir: 'web' }, 'choose', 'web')).toBe(false)
    expect(matchesProfile({ profileDir: 'web' }, 'web', 'web')).toBe(true)
  })
  it('reuses a fresh heartbeat without starting another process', async () => {
    const { actions, runtime } = fixture()
    actions.ready.mockReturnValue(true)
    expect((await runtime.request(false)).already).toBe(true)
    expect(actions.launch).not.toHaveBeenCalled()
  })
  it('waits for an existing process, then allows retry and activation', async () => {
    vi.useFakeTimers()
    const { actions, runtime } = fixture('desktop', 'running')
    const pending = runtime.request(false)
    await vi.advanceTimersByTimeAsync(16000)
    expect((await pending).message).toContain('超时')
    expect((await runtime.request(true)).ok).toBe(true)
    expect(actions.launch).not.toHaveBeenCalled()
  })
  it('coalesces five launches with open requests', async () => {
    const { actions, runtime } = fixture()
    const replies = await Promise.all([false, true, true, false, true].map(open => runtime.request(open)))
    expect(replies.every(r => r.started)).toBe(true)
    expect(actions.launch).toHaveBeenCalledTimes(1)
  })
  it('waits for the bridge after successful launch', async () => {
    vi.useFakeTimers()
    const { runtime, actions } = fixture()
    const pending = runtime.request(false)
    await vi.advanceTimersByTimeAsync(800)
    actions.ready.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(800)
    expect((await pending).started).toBe(true)
    expect(actions.launch).toHaveBeenCalledTimes(1)
  })
  it('suppresses a second launch before the process is visible', async () => {
    vi.useFakeTimers()
    const { runtime, actions } = fixture()
    await runtime.request(true)
    const pending = runtime.request(false)
    await vi.advanceTimersByTimeAsync(800)
    actions.ready.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(800)
    expect((await pending).ok).toBe(true)
    expect(actions.launch).toHaveBeenCalledTimes(1)
  })
  it('does not launch Desktop on an unrelated Web port', async () => {
    const { runtime, actions, target } = fixture('web')
    expect((await runtime.request(false)).message).toContain('端口')
    await runtime.request(true)
    expect(actions.openWeb).toHaveBeenCalledWith(target.dshGui)
    expect(actions.launch).not.toHaveBeenCalled()
  })
  it('stops on ambiguous or changed targets', async () => {
    const { runtime, actions, target } = fixture('choose')
    expect((await runtime.request(true)).ok).toBe(false)
    target.mode = 'desktop'
    const pending = runtime.request(false)
    target.mode = 'web'
    expect((await pending).ok).toBe(false)
    expect(actions.launch).not.toHaveBeenCalled()
    expect(actions.openWeb).not.toHaveBeenCalled()
  })
})
