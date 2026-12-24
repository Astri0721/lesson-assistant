import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import type { DshEnvStatus } from '../shared/api-types'

const run = promisify(execFile)

// Include hidden Electron windows, which Process.MainWindowHandle skips in the tray.
const activate = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DesktopWindow {
  delegate bool Visitor(IntPtr h, IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visit, IntPtr arg);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder name, int size);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static bool Focus(int[] ids) {
    IntPtr target = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr arg) {
      int pid;
      GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(ids, pid) < 0 || GetWindowTextLength(h) == 0) return true;
      var name = new StringBuilder(128);
      GetClassName(h, name, name.Capacity);
      if (name.ToString() != "Chrome_WidgetWin_1") return true;
      target = h;
      return false;
    }, IntPtr.Zero);
    if (target == IntPtr.Zero) return false;
    ShowWindowAsync(target, IsIconic(target) ? 9 : 5);
    System.Threading.Thread.Sleep(100);
    return GetForegroundWindow() == target || SetForegroundWindow(target);
  }
}
'@
if ([DesktopWindow]::Focus([int[]]$instances.Id)) { 'focused' } else { 'running' }
`

export type DesktopState = 'absent' | 'running' | 'focused'
export async function desktopState(exe: string, focus = false): Promise<DesktopState> {
  if (!exe) return 'absent'
  const script = `
$name = [IO.Path]::GetFileNameWithoutExtension($env:LESSON_DSH_PATH)
$instances = @(Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:LESSON_DSH_PATH })
if (!$instances.Count) { 'absent' } else {
${focus ? activate : "'running'"}
}`
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 6000, env: { ...process.env, LESSON_DSH_PATH: exe },
  })
  const state = stdout.trim()
  if (state === 'absent' || state === 'running' || state === 'focused') return state
  throw new Error('无法确认 Desktop 进程，请检查后重试')
}

export function matchesProfile(raw: Record<string, unknown>, mode: DshEnvStatus['mode'], profile: string) {
  return mode !== 'choose' && typeof raw.profileDir === 'string'
    && resolve(raw.profileDir).toLowerCase() === resolve(profile).toLowerCase()
}

type Result = { ok: boolean; message: string; started?: boolean; already?: boolean }
type Target = Pick<DshEnvStatus, 'mode' | 'dshGui' | 'dshExe' | 'profileDir'>
type Actions = {
  target: () => Target
  ready: () => boolean
  desktop: typeof desktopState
  launch: (exe: string) => Promise<string>
  openWeb: (url: string) => Promise<void>
  reachable: (url: string) => Promise<boolean>
}

export class DshRuntime {
  private pending?: Promise<Result>
  private focusRequested = false
  private recentLaunch?: { exe: string; until: number }

  constructor(private actions: Actions) {}

  request(open: boolean): Promise<Result> {
    if (open) this.focusRequested = true
    this.pending ??= this.perform().catch((error: Error) => ({ ok: false, message: error.message }))
      .finally(() => { this.pending = undefined; this.focusRequested = false })
    return this.pending
  }

  private async perform(): Promise<Result> {
    const a = this.actions
    const { mode, dshExe, dshGui, profileDir } = a.target()
    const changed = () => {
      const current = a.target()
      return current.mode !== mode || current.profileDir !== profileDir || current.dshExe !== dshExe || current.dshGui !== dshGui
    }
    const fail = (message: string) => ({ ok: false, message })
    const ready = { ok: true, already: true, message: '当前环境的引擎已就绪' }
    if (mode === 'choose') return fail('请在设置中选择 DSH Desktop 或 Web 后保存')
    if (mode === 'web') {
      if (!this.focusRequested && a.ready()) return ready
      const responding = this.focusRequested || await a.reachable(dshGui)
      if (changed()) return fail('环境已切换，请重试')
      if (this.focusRequested) {
        await a.openWeb(dshGui)
        return { ok: true, message: '已打开 DSH Web' }
      }
      if (a.ready()) return ready
      return fail(responding
        ? 'Web 地址有响应，未收到当前插件心跳。请检查端口占用和插件配置。'
        : 'DSH Web 未连接。请启动 Web 服务，或在设置中选择 Desktop 并保存。')
    }
    if (!this.focusRequested && a.ready()) return ready
    if (!dshExe) return fail('请在设置中选择 DSH Desktop.exe 的安装路径')
    const state = await a.desktop(dshExe, this.focusRequested)
    if (changed()) return fail('环境已切换，请重试')
    if (state === 'focused') return { ok: true, already: true, message: '已唤起 DSH Desktop' }
    const starting = this.recentLaunch?.exe === dshExe && this.recentLaunch.until > Date.now()
    const launched = state === 'absent' && !starting && !a.ready()
    if (launched) {
      const error = await a.launch(dshExe)
      if (error) return fail(error)
      this.recentLaunch = { exe: dshExe, until: Date.now() + 15000 }
      if (this.focusRequested) return { ok: true, started: true, message: '已打开 DSH Desktop' }
    }
    for (let i = 0; i < 20; i++) {
      if (changed()) return fail('环境已切换，请重试')
      if (this.focusRequested) {
        if (await a.desktop(dshExe, true) === 'focused') return { ok: true, message: '已唤起 DSH Desktop' }
        if (i >= 2) return fail('未能唤起 Desktop 窗口，请从系统托盘打开')
      } else if (a.ready()) return { ...ready, already: !launched, started: launched }
      await new Promise(resolve => setTimeout(resolve, 750))
    }
    return fail('等待 Desktop 插件心跳超时。请检查首次初始化和插件配置，重启 DSH 后重试。')
  }
}
