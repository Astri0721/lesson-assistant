import { Injectable, Optional, type OnModuleInit } from '@nestjs/common'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULTS_CONTROL, paths as defaultPaths } from '../core/paths.js'
import { loadShared } from '../core/shared-loader.js'
import type { NotesCore, NotesCoreFull, NoteView } from '../core/notes-types.js'

/* ── 类型（与旧 web/server.mjs 输出契约一致；前端 src/types.ts 据此） ── */

export interface Control {
  version: number
  updatedAt: number
  enabled: boolean
  pollIntervalMs: number
  stablePolls: number
  bridgePollMs: number
  deliverEnabled: boolean
  serialization: boolean
  requests: unknown[]
}

export type { NotesCore, NotesCoreFull, NoteView }

let notesCorePromise: Promise<NotesCoreFull> | null = null
function notesCore(): Promise<NotesCoreFull> {
  notesCorePromise ??= loadShared<NotesCoreFull>('notes')
  return notesCorePromise
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(Number(value) || min)))
}

@Injectable()
export class StateService implements OnModuleInit {
  readonly paths: typeof defaultPaths
  private readonly pythonOption?: string | null
  private readonly md2docxOption?: string | null
  private viewCache: NoteView | null = null
  private foregroundCache: { at: number; value: { title: string; proc: string; at: number } | null } = { at: 0, value: null }
  private foregroundBusy = false

  constructor(@Optional() options?: { paths?: typeof defaultPaths; python?: string | null; md2docx?: string | null }) {
    this.paths = options?.paths ?? defaultPaths
    this.pythonOption = options?.python
    this.md2docxOption = options?.md2docx
  }

  /* ── 控制文件（面板单写者；本服务只读+校验+回收已执行请求） ── */

  readControl(): Control {
    const core = this.syncCore()
    const raw = core.readJsonSafe(this.paths.controlPath, null) as Partial<Control> | null
    const merged: Control = { ...DEFAULTS_CONTROL, ...raw, requests: Array.isArray(raw?.requests) ? raw.requests : [] }
    return this.validateControl(merged)
  }

  writeControl(patch: Record<string, unknown>): Control {
    const current = this.readControl()
    const next: Control = { ...current, ...patch, version: 1, updatedAt: Date.now() }
    const validated = this.validateControl(next)
    this.syncCore().atomicWrite(this.paths.controlPath, JSON.stringify(validated, null, 2) + '\n')
    return validated
  }

  private validateControl(control: Control): Control {
    return {
      ...control,
      pollIntervalMs: clamp(control.pollIntervalMs, 5000, 120000),
      stablePolls: clamp(control.stablePolls, 1, 5),
      bridgePollMs: clamp(control.bridgePollMs, 2000, 60000),
      enabled: control.enabled !== false,
      deliverEnabled: control.deliverEnabled !== false,
      serialization: control.serialization !== false,
      requests: Array.isArray(control.requests) ? control.requests : [],
    }
  }

  /** 桥接把已执行请求记进 engine.done，面板据此回收（唯一写者原则不变）。 */
  pruneDoneRequests(): Control {
    const control = this.readControl()
    if (!control.requests.length) return control
    const engine = this.readEngine() as { done?: unknown[] } | null
    const done = new Set(Array.isArray(engine?.done) ? engine.done : [])
    const pending = control.requests.filter((req) => !done.has((req as { id?: unknown })?.id))
    if (pending.length === control.requests.length) return control
    return this.writeControl({ requests: pending })
  }

  /* ── 引擎心跳 ── */

  readEngine(): Record<string, unknown> | null {
    return this.syncCore().readJsonSafe(this.paths.enginePath, null) as Record<string, unknown> | null
  }

  engineFresh(engine: Record<string, unknown> | null): boolean {
    const ts = engine?.ts
    return typeof ts === 'number' && Date.now() - ts < 20000
  }

  async engineOnline(): Promise<boolean> {
    try {
      await fetch(this.paths.dshGui + '/', { signal: AbortSignal.timeout(1500) })
      return true
    } catch {
      return false
    }
  }

  private waitApplied(want: boolean, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const started = Date.now()
      const tick = (): void => {
        const engine = this.readEngine()
        const applied = (engine?.applied as { enabled?: boolean } | undefined)?.enabled
        if (applied === want) return resolve(true)
        if (Date.now() - started > timeoutMs) return resolve(false)
        setTimeout(tick, 300)
      }
      tick()
    })
  }

  /** 改笔记前先把引擎暂停（串行化：与 coursemap 的整文件原子写互斥）。 */
  async withEnginePaused<T>(task: (ctx: { paused: boolean }) => Promise<T>): Promise<T> {
    const control = this.readControl()
    const engine = this.readEngine()
    if (!control.serialization || !this.engineFresh(engine) || control.enabled === false) {
      return task({ paused: false })
    }
    this.writeControl({ enabled: false })
    // 桥接热改 coursemap 需重跑 apply（约 3-4s）+ 心跳刷新（≤5s）：等待上限 12s
    const paused = await this.waitApplied(false, 12000)
    try {
      return await task({ paused })
    } finally {
      this.writeControl({ enabled: true })
    }
  }

  /* ── 前台窗口（复用旧 poll-fg.ps1，结果写文件防编码问题） ── */

  readForeground(force = false): { title: string; proc: string; at: number } | null {
    if (!force && this.foregroundCache.value && Date.now() - this.foregroundCache.at < 5000) {
      return this.foregroundCache.value
    }
    if (this.foregroundBusy) return this.foregroundCache.value
    if (!existsSync(this.paths.foregroundScript)) return this.foregroundCache.value
    this.foregroundBusy = true
    try {
      this.syncCore().ensureDir(this.paths.stateDir)
      spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.paths.foregroundScript, '-OutFile', this.paths.foregroundOut],
        { timeout: 8000, windowsHide: true, stdio: 'ignore' },
      )
      const text = existsSync(this.paths.foregroundOut)
        ? readFileSync(this.paths.foregroundOut, 'utf8').replace(/^\uFEFF/, '')
        : ''
      const title = (text.match(/^TITLE=(.*)$/m)?.[1] ?? '').trim()
      const proc = (text.match(/^PROC=(.*)$/m)?.[1] ?? '').trim()
      const value = { title, proc, at: Date.now() }
      this.foregroundCache = { at: Date.now(), value }
      return value
    } catch {
      return this.foregroundCache.value
    } finally {
      this.foregroundBusy = false
    }
  }

  /* ── 日志与事件 ── */

  tailText(file: string, maxBytes = 65536): string {
    if (!existsSync(file)) return ''
    const size = statSync(file).size
    const start = Math.max(0, size - maxBytes)
    try {
      const buf = readFileSync(file)
      let slice = buf.subarray(start)
      const nl = slice.indexOf(10)
      if (nl !== -1) slice = slice.subarray(nl + 1)
      return slice.toString('utf8')
    } catch {
      return ''
    }
  }

  parsePollLine(line: string): PollEvent | null {
    const m = /^\[([^\]]+)\]\s+(.*)$/.exec(line)
    if (!m) return null
    const at = m[1] ?? ''
    const rest = m[2] ?? ''
    let mm: RegExpExecArray | null
    if ((mm = /^fg proc=(\S*) title=(.*)$/.exec(rest))) return { at, kind: 'fg', proc: mm[1] ?? '', title: this.unquote(mm[2]) }
    if ((mm = /^browser proc=(\S*) cleaned=(.*)$/.exec(rest))) return { at, kind: 'browser', proc: mm[1] ?? '', title: this.unquote(mm[2]) }
    if ((mm = /^classify title=(.*?) result=(.*)$/.exec(rest))) return { at, kind: 'classify', title: this.unquote(mm[1]), result: this.safeJson(mm[2]) }
    if ((mm = /^bili content title=(.*?) bvid=(\S*) danmaku=(\d+) comments=(\d+) transcript=(\d+)/.exec(rest))) {
      return { at, kind: 'fetch', title: this.unquote(mm[1]), bvid: mm[2] ?? '', danmaku: Number(mm[3]), comments: Number(mm[4]) }
    }
    if ((mm = /^bili fetch error title=(.*?) msg=(.*)$/.exec(rest))) return { at, kind: 'fetchError', title: this.unquote(mm[1]), message: mm[2] ?? '' }
    if ((mm = /^(error|startup docx error) (.*)$/.exec(rest))) return { at, kind: 'error', message: rest }
    return null
  }

  recentEvents(limit = 40): PollEvent[] {
    const events: PollEvent[] = []
    for (const line of this.tailText(this.paths.pollLog).split(/\r?\n/)) {
      if (!line) continue
      const event = this.parsePollLine(line)
      if (event) events.push(event)
    }
    return events.slice(-limit).reverse()
  }

  private unquote(text: string | undefined): string {
    const s = String(text ?? '').trim()
    if (s.startsWith('"') && s.endsWith('"')) {
      try {
        return JSON.parse(s) as string
      } catch {
        return s.slice(1, -1)
      }
    }
    return s
  }

  private safeJson(text: string | undefined): unknown {
    try {
      return JSON.parse(String(text ?? '')) as unknown
    } catch {
      return String(text ?? '')
    }
  }

  /* ── 快照（与旧版字段一致） ── */

  private syncCore(): NotesCoreFull {
    // 同步取已加载的模块；首次调用前的读取走异步路径由 async 方法保证
    if (!this.cachedCore) throw new Error('notes-core 尚未加载（先 await prepare()）')
    return this.cachedCore
  }

  private cachedCore: NotesCoreFull | null = null
  private preparePromise: Promise<void> | null = null

  async onModuleInit(): Promise<void> {
    await this.prepare()
  }

  async prepare(): Promise<void> {
    this.preparePromise ??= notesCore().then((core) => {
      this.cachedCore = core
    })
    await this.preparePromise
  }

  /** 供依赖方（notes/import 域）取已加载的 notes-core。 */
  async core(): Promise<NotesCoreFull> {
    await this.prepare()
    return this.syncCore()
  }

  /** 构造 notes-core 高层操作所需的视图（python/md2docx 每实例探测一次）。 */
  async noteView(): Promise<NoteView> {
    await this.prepare()
    const core = this.syncCore()
    this.viewCache ??= {
      manualsDir: this.paths.manualsDir,
      notesDir: this.paths.notesDir,
      statePath: this.paths.statePath,
      ledgerPath: this.paths.ledgerPath,
      outputDir: this.paths.outputDir,
      python: this.pythonOption !== undefined ? this.pythonOption : core.findPython(),
      md2docx:
        this.md2docxOption !== undefined
          ? this.md2docxOption
          : core.resolveMd2docx({ dshHome: join(process.env.USERPROFILE ?? '', '.dsh'), workspace: this.paths.workspace }),
    }
    return this.viewCache
  }

  async notesSummary() {
    await this.prepare()
    const core = this.syncCore()
    const notes = core.listNotes(this.paths.manualsDir)
    const ledger = core.readLedger(this.paths.ledgerPath)
    const state = core.readCourseState(this.paths.statePath)
    const subjects = Object.keys(state.subjects ?? {}).map((subject) => {
      const videos = state.subjects?.[subject]?.videos ?? []
      const docxPath = join(this.paths.outputDir, subject, '学习手册.docx')
      let docx: { exists: boolean; bytes?: number; updatedAt?: number }
      try {
        const st = statSync(docxPath)
        docx = { exists: true, bytes: st.size, updatedAt: Math.round(st.mtimeMs) }
      } catch {
        docx = { exists: false }
      }
      return { subject, videos: videos.length, notes: notes.filter((n) => n.subject === subject).length, docx }
    })
    const counts = { delivered: 0, baseline: 0, failed: 0, gaveup: 0 }
    for (const entry of Object.values(ledger.notes)) {
      const status = entry.status
      if (status in counts) counts[status as keyof typeof counts] += 1
    }
    return {
      subjects,
      notes: notes.map((n) => ({
        id: n.id,
        subject: n.subject,
        title: n.title,
        hash: n.hash,
        chars: n.chars,
        status: ledger.notes[n.id]?.status ?? 'pending',
        sessionId: ledger.notes[n.id]?.sessionId ?? '',
        updatedAt: n.manualUpdatedAt,
      })),
      ledger: { total: Object.keys(ledger.notes).length, counts, primed: ledger.primed },
    }
  }

  pipelineView(events: PollEvent[], notes: Array<{ subject: string; title: string; chars: number; status: string; sessionId: string }>) {
    const cutoff = Date.now() - 30 * 60000
    const recent = (event: PollEvent): boolean => {
      const at = Date.parse(event.at)
      return Number.isFinite(at) && at >= cutoff
    }
    const browserProcs = new Set(['chrome', 'msedge', 'edge', 'firefox', 'slbrowser', '360chrome', 'bilibili', '哔哩哔哩'])
    const isBrowserProc = (proc?: string): boolean => browserProcs.has(String(proc ?? '').toLowerCase().replace(/\.exe$/, ''))
    const latest =
      events.find((e) => (e.kind === 'classify' || e.kind === 'browser') && e.title && recent(e)) ??
      events.find((e) => e.kind === 'fg' && e.title && isBrowserProc(e.proc) && recent(e))
    const title = latest?.title ?? ''
    const stages = [
      { key: 'detect', label: '检测到前台视频', done: false, detail: '' },
      { key: 'classify', label: 'LLM 学科分类', done: false, detail: '' },
      { key: 'fetch', label: '抓取简介/弹幕/评论', done: false, detail: '' },
      { key: 'summarize', label: '总结并写入手册', done: false, detail: '' },
      { key: 'deliver', label: '投递到新会话', done: false, detail: '' },
    ]
    if (!title) return { title: '', stages }
    stages[0].done = true
    stages[0].detail = title
    const classify = events.find((e) => e.kind === 'classify' && e.title === title)
    if (classify) {
      stages[1].done = true
      const result = classify.result as { isCourse?: boolean; subject?: string } | undefined
      stages[1].detail = result?.isCourse === false ? '非课程，已忽略' : '学科：' + (result?.subject ?? '?')
    }
    const fetched = events.find((e) => e.kind === 'fetch' && e.title === title)
    if (fetched) {
      stages[2].done = true
      stages[2].detail = 'bvid ' + fetched.bvid + ' · 弹幕 ' + fetched.danmaku + ' · 评论 ' + fetched.comments
    } else if (events.some((e) => e.kind === 'fetchError' && e.title === title)) {
      stages[2].detail = '抓取失败（仅用标题总结）'
    }
    const note = notes.find((n) => normTitleLocal(n.title) === normTitleLocal(title))
    if (note) {
      stages[3].done = true
      stages[3].detail = note.subject + ' · ' + note.chars + ' 字'
      if (note.status === 'delivered') {
        stages[4].done = true
        stages[4].detail = note.sessionId || '已交付'
      } else if (note.status === 'baseline') {
        stages[4].detail = '历史笔记（基线，未投递）'
      }
    }
    return { title, stages }
  }

  importSummary() {
    const core = this.syncCore()
    const job = core.readJsonSafe(this.paths.importJobPath, null) as { id?: string; episodes?: unknown[]; cancel?: boolean; collection?: unknown } | null
    const status = core.readJsonSafe(this.paths.importStatusPath, null) as
      | { jobId?: string; state?: string; done?: number; current?: unknown; results?: unknown[]; startedAt?: number; updatedAt?: number; lastError?: string }
      | null
    const sameJob = Boolean(job?.id && status?.jobId === job.id)
    const results = (sameJob ? status?.results ?? [] : []) as unknown[]
    return {
      jobId: job?.id ?? '',
      hasJob: Boolean(job),
      cancel: Boolean(job?.cancel),
      collection: (job?.collection as Record<string, unknown>) ?? null,
      total: job?.episodes?.length ?? 0,
      state: sameJob ? (status?.state ?? 'running') : job ? 'pending' : 'idle',
      done: sameJob ? (status?.done ?? 0) : 0,
      current: sameJob ? (status?.current as { index: number; title: string } | null) ?? null : null,
      results: results.slice(-20),
      errors: sameJob ? results.filter((r) => !(r as { ok?: boolean })?.ok).length : 0,
      startedAt: sameJob ? (status?.startedAt ?? 0) : 0,
      updatedAt: sameJob ? (status?.updatedAt ?? 0) : 0,
      lastError: sameJob ? (status?.lastError ?? '') : '',
      engineFresh: this.engineFresh(this.readEngine()),
    }
  }

  async snapshot() {
    await this.prepare()
    const control = this.pruneDoneRequests()
    const engine = this.readEngine()
    const summary = await this.notesSummary()
    const events = this.recentEvents(40)
    const foreground = this.readForeground()
    const view = await this.noteView()
    const online = this.engineFresh(engine) || (await this.engineOnline())
    return {
      at: Date.now(),
      control,
      engine: { raw: engine, fresh: this.engineFresh(engine) },
      engineOnline: online,
      state: online ? (this.engineFresh(engine) ? (control.enabled ? 'running' : 'paused') : 'online') : 'offline',
      foreground,
      events,
      pipeline: this.pipelineView(events, summary.notes),
      import: this.importSummary(),
      notes: summary,
      env: {
        outputDir: this.paths.outputDir,
        manualsDir: this.paths.manualsDir,
        notesDir: this.paths.notesDir,
        python: view.python,
        md2docx: view.md2docx,
        dshGui: this.paths.dshGui,
      },
    }
  }
}

function normTitleLocal(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

export interface PollEvent {
  at: string
  kind: string
  proc?: string
  title?: string
  result?: unknown
  message?: string
  bvid?: string
  danmaku?: number
  comments?: number
}