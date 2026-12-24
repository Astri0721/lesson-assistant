import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import type { ConfigSyncResult, SetupState } from '../shared/api-types'
import { missingDshCliMessage, type DshManager, type PluginKey } from './dsh'
import type { AppPaths } from './paths'

export interface SetupControllerOptions {
  dsh: DshManager
  getPaths: () => AppPaths
  logApp: (message: string) => void
}

export class SetupController {
  private state: SetupState = { phase: 'idle', message: '尚未检查 DSH 环境', logs: [], at: 0, auto: false }
  private setupPromise: Promise<{ ok: boolean; message: string; logs: string[] }> | null = null
  private recheckTimer: NodeJS.Timeout | null = null
  private missingPrereq = true

  constructor(private readonly options: SetupControllerOptions) {}

  getState(): SetupState {
    return this.state
  }

  async run(auto: boolean, key?: PluginKey, rollback = false): Promise<{ ok: boolean; message: string; logs: string[] }> {
    if (this.setupPromise) return { ok: false, message: '正在处理插件，请稍候。', logs: [] }
    this.state = {
      phase: 'running',
      message: auto ? '正在自动检查和安装 DSH 插件…' : '正在检查和安装 DSH 插件…',
      logs: [],
      at: Date.now(),
      auto,
    }
    this.options.logApp(`环境检查开始（${auto ? '自动' : '手动'}）`)
    this.setupPromise = (async () => {
      try {
        if (!auto) this.options.dsh.refreshDetection()
        const status = this.options.dsh.status()
        this.missingPrereq = !status.cli || !status.profileExists
        if (status.issue || !status.cli || !status.profileExists) {
          const message = status.issue || (!status.cli
            ? missingDshCliMessage
            : '找不到 DSH 配置目录：' + status.profileDir + '（请先启动一次 DSH Web / Desktop）')
          this.state = { phase: 'failed', message, logs: [], at: Date.now(), auto }
          this.options.logApp('环境检查：' + message)
          return { ok: false, message, logs: [] }
        }
        const progress = (message: string, logs: string[]) => {
          this.state = { phase: 'running', message, logs: logs.slice(-40), at: Date.now(), auto }
          this.options.logApp('环境检查进度：' + message)
        }
        const result = key
          ? await (rollback ? this.options.dsh.rollbackPlugin(key) : this.options.dsh.installOne(key))
          : await this.options.dsh.installMissing(progress)
        this.state = {
          phase: result.ok ? 'done' : 'failed',
          message: result.message,
          logs: result.logs.slice(-40),
          at: Date.now(),
          auto,
        }
        this.options.logApp('环境检查：' + result.message)
        if (result.logs.length > 0) this.options.logApp(result.logs.join('\n'))
        return result
      } catch (error) {
        const message = '环境检查失败：' + (error instanceof Error ? error.message : String(error))
        this.state = { phase: 'failed', message, logs: this.state.logs, at: Date.now(), auto }
        this.options.logApp(message)
        return { ok: false, message, logs: [] }
      }
    })()
    try {
      return await this.setupPromise
    } finally {
      this.setupPromise = null
    }
  }

  syncProfileConfig(): ConfigSyncResult | null {
    try {
      if (!this.options.dsh.status().profileExists) return null
      return this.options.dsh.ensureProfileConfig()
    } catch (error) {
      return { ok: false, message: '同步 DSH 配置失败：' + (error instanceof Error ? error.message : String(error)) }
    }
  }

  async restartDsh(): Promise<{ ok: boolean; message: string }> {
    if (this.options.dsh.environmentMode() !== 'desktop') return { ok: false, message: '请先选择 Desktop 环境。Web 服务需手动重启。' }
    const exe = this.options.dsh.exe() ?? this.options.getPaths().dshExe
    if (!exe || !existsSync(exe)) {
      return { ok: false, message: '未找到 DSH Desktop 程序，无法自动重启，请手动重启 DSH。' }
    }
    const escaped = exe.replace(/'/g, "''")
    const script = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${escaped}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
    await new Promise<void>((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        windowsHide: true,
        stdio: 'ignore',
      })
      child.on('close', () => resolve())
      child.on('error', () => resolve())
    })
    await new Promise((resolve) => setTimeout(resolve, 900))
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: dirname(exe) })
    child.unref()
    return { ok: true, message: '已请求重启 DSH Desktop，等待心跳…' }
  }

  startRecheck(): void {
    if (this.recheckTimer) return
    this.recheckTimer = setInterval(() => {
      void (async () => {
        if (this.setupPromise) return
        try {
          let status = this.options.dsh.status()
          if (!status.cli || !status.profileExists) {
            this.options.dsh.refreshDetection()
            status = this.options.dsh.status()
          }
          const missing = !status.cli || !status.profileExists
          if (!missing && this.missingPrereq) {
            this.missingPrereq = false
            if (this.state.phase === 'idle' || this.state.phase === 'failed') void this.run(true)
            return
          }
          if (!missing && this.state.phase === 'idle') {
            const ready = status.plugins.every((plugin) => plugin.installed && plugin.configured)
            if (!ready) void this.run(true)
          }
          this.missingPrereq = missing
        } catch {
          /* 忽略检测错误 */
        }
      })()
    }, 20000)
  }

  stop(): void {
    if (this.recheckTimer) {
      clearInterval(this.recheckTimer)
      this.recheckTimer = null
    }
  }
}
