import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import * as biliCore from '../shared/bili.mjs'
import * as notesCore from '../shared/notes-core.mjs'
import { DEFAULTS_CONTROL, type AppPaths } from './paths'

type NotesModule = typeof notesCore
type BiliModule = typeof biliCore

export interface NoteView {
  manualsDir: string
  notesDir: string
  statePath: string
  ledgerPath: string
  outputDir: string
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

export const IMPORT_DEFAULT_MAX = 20
export const IMPORT_HARD_MAX = 60

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(Number(value) || min)))
}

export function cleanTitle(title: string): string {
  return title.replace(/^(P|p)\d+[\s.、:：-]*/, '').trim() || title
}

export function markImported<T extends { title?: string }>(
  episodes: T[],
  knownKeys: Iterable<string>,
  normTitle: (t: string) => string,
): Array<T & { imported: boolean }> {
  return episodes.map((episode) => {
    const title = String(episode.title || '')
    const clean = cleanTitle(title)
    const imported = [...knownKeys].some((key) => key.endsWith('#' + normTitle(clean)) || key.endsWith('#' + normTitle(title)))
    return { ...episode, imported }
  })
}

export function defaultSelection(
  episodes: Array<{ index?: number; imported?: boolean }>,
  collection: { kind?: string; currentPage?: number } | undefined,
  max = IMPORT_DEFAULT_MAX,
): number[] {
  const selected: number[] = []
  const kind = collection?.kind ?? 'single'
  if (kind === 'multipart') {
    const currentPage = Number(collection?.currentPage) || 0
    if (currentPage > 0 && episodes.some((e) => Number(e.index) === currentPage)) selected.push(currentPage)
    else for (const episode of episodes.filter((e) => !e.imported).slice(0, 5)) selected.push(Number(episode.index))
  } else {
    for (const episode of episodes.filter((e) => !e.imported)) selected.push(Number(episode.index))
  }
  return selected.slice(0, max)
}

export class LessonService {
  paths: AppPaths
  private foregroundCache: { at: number; value: { title: string; proc: string; at: number } | null } = { at: 0, value: null }
  private foregroundBusy = false
  private onlineCache = { at: 0, value: false }
  private notesCache: { key: string; data: ReturnType<LessonService['buildNotesSummary']> } | null = null

  constructor(paths: AppPaths) {
    this.paths = paths
  }

  updatePaths(paths: AppPaths): void {
    this.paths = paths
    this.foregroundCache = { at: 0, value: null }
    this.notesCache = null
  }

  private core(): NotesModule {
    return notesCore
  }

  private bili(): BiliModule {
    return biliCore
  }

  /* ── 控制文件 ── */

  readControl(): typeof DEFAULTS_CONTROL & Record<string, unknown> {
    const core = this.core()
    const raw = core.readJsonSafe(this.paths.controlPath, null) as Record<string, unknown> | null
    const merged = {
      ...DEFAULTS_CONTROL,
      ...raw,
      requests: Array.isArray(raw?.requests) ? raw.requests : [],
    }
    return this.validateControl(merged)
  }

  writeControl(patch: Record<string, unknown>): ReturnType<LessonService['readControl']> {
    const current = this.readControl()
    const next = { ...current, ...patch, version: 1, updatedAt: Date.now() }
    const validated = this.validateControl(next)
    this.core().atomicWrite(this.paths.controlPath, JSON.stringify(validated, null, 2) + '\n')
    return validated
  }

  private validateControl(control: Record<string, any>): any {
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

  pruneDoneRequests(): any {
    const control = this.readControl()
    if (!control.requests.length) return control
    const engine = this.readEngine() as { done?: unknown[] } | null
    const done = new Set(Array.isArray(engine?.done) ? engine.done : [])
    const pending = control.requests.filter((req: any) => !done.has(req?.id))
    if (pending.length === control.requests.length) return control
    return this.writeControl({ requests: pending })
  }

  /* ── 引擎心跳 ── */

  readEngine(): Record<string, any> | null {
    return this.core().readJsonSafe(this.paths.enginePath, null) as Record<string, any> | null
  }

  engineFresh(engine: Record<string, any> | null): boolean {
    const ts = engine?.ts
    return typeof ts === 'number' && Date.now() - ts < 20000
  }

  async engineOnline(force = false): Promise<boolean> {
    if (!force && Date.now() - this.onlineCache.at < 3000) return this.onlineCache.value
    let value = false
    try {
      await fetch(this.paths.dshGui + '/', { signal: AbortSignal.timeout(900) })
      value = true
    } catch {
      value = false
    }
    this.onlineCache = { at: Date.now(), value }
    return value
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

  async withEnginePaused<T>(task: (ctx: { paused: boolean }) => Promise<T>): Promise<T> {
    const control = this.readControl()
    const engine = this.readEngine()
    if (!control.serialization || !this.engineFresh(engine) || control.enabled === false) {
      return task({ paused: false })
    }
    this.writeControl({ enabled: false })
    const paused = await this.waitApplied(false, 12000)
    if (!paused) {
      this.writeControl({ enabled: true })
      throw new Error('引擎未及时暂停，已取消本次修改，避免与引擎同时写入手册。请稍后再试，或在设置里关闭「串行保护」。')
    }
    try {
      return await task({ paused })
    } finally {
      this.writeControl({ enabled: true })
    }
  }

  /* ── 前台窗口 ── */

  async readForeground(force = false): Promise<{ title: string; proc: string; at: number } | null> {
    if (!force && this.foregroundCache.value && Date.now() - this.foregroundCache.at < 5000) {
      return this.foregroundCache.value
    }
    if (this.foregroundBusy) return this.foregroundCache.value
    if (!existsSync(this.paths.foregroundScript)) return this.foregroundCache.value
    this.foregroundBusy = true
    try {
      this.core().ensureDir(this.paths.stateDir)
      await new Promise<void>((resolve) => {
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.paths.foregroundScript, '-OutFile', this.paths.foregroundOut],
          { windowsHide: true, stdio: 'ignore' },
        )
        let settled = false
        const finish = (): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(() => {
          try {
            child.kill()
          } catch {
            /* 忽略 */
          }
          finish()
        }, 6000)
        child.on('error', finish)
        child.on('close', finish)
      })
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

  /* ── 快照 ── */

  listTrash() {
    return this.core().listTrash(this.noteView())
  }

  restoreNote(id: string) {
    return this.withEnginePaused(() => this.core().restoreNote(this.noteView(), id))
  }

  noteView(): NoteView {
    return {
      manualsDir: this.paths.manualsDir,
      notesDir: this.paths.notesDir,
      statePath: this.paths.statePath,
      ledgerPath: this.paths.ledgerPath,
      outputDir: this.paths.outputDir,
    }
  }

  private notesFingerprint(): string {
    const parts: string[] = []
    const add = (file: string): void => {
      try {
        const st = statSync(file)
        parts.push(file + ':' + st.size + ':' + Math.round(st.mtimeMs))
      } catch {
        parts.push(file + ':-')
      }
    }
    try {
      for (const file of readdirSync(this.paths.manualsDir).sort()) add(join(this.paths.manualsDir, file))
    } catch {
      /* 目录不存在 */
    }
    add(this.paths.statePath)
    add(this.paths.ledgerPath)
    add(this.paths.controlPath)
    try {
      for (const dir of readdirSync(this.paths.outputDir).sort()) add(join(this.paths.outputDir, dir, '学习手册.docx'))
    } catch {
      /* 目录不存在 */
    }
    return parts.join('|')
  }

  notesSummary() {
    const key = this.notesFingerprint()
    if (this.notesCache && this.notesCache.key === key) return this.notesCache.data
    const data = this.buildNotesSummary()
    this.notesCache = { key, data }
    return data
  }

  private buildNotesSummary() {
    const core = this.core()
    const notes = core.listNotes(this.paths.manualsDir) as any[]
    const ledger = core.readLedger(this.paths.ledgerPath) as any
    const control = this.readControl()
    const state = core.readCourseState(this.paths.statePath) as any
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
    for (const entry of Object.values(ledger.notes ?? {})) {
      const status = (entry as any).status
      if (status in counts) counts[status as keyof typeof counts] += 1
    }
    const queued = new Set(
      (Array.isArray(control.requests) ? control.requests : [])
        .filter((req: any) => req && req.type === 'redeliver')
        .map((req: any) => `${req.subject ?? ''}#${normTitleLocal(String(req.title ?? ''))}`),
    )
    return {
      subjects,
      notes: notes.map((n, index) => {
        const entry = ledger.notes?.[n.id] ?? {}
        return {
          id: n.id,
          subject: n.subject,
          title: n.title,
          hash: n.hash,
          chars: n.chars,
          status: entry.status ?? 'pending',
          sessionId: entry.sessionId ?? '',
          updatedAt: n.manualUpdatedAt,
          order: index,
          deliveredAt: Number(entry.deliveredAt) || 0,
          attempts: Number(entry.attempts) || 0,
          lastError: typeof entry.lastError === 'string' ? entry.lastError : '',
          importedAt: Number(entry.importedAt) || 0,
          queued: queued.has(`${n.subject}#${normTitleLocal(n.title)}`),
        }
      }),
      ledger: { total: Object.keys(ledger.notes ?? {}).length, counts, primed: Boolean(ledger.primed) },
    }
  }

  pipelineView(events: PollEvent[], notes: Array<{ id?: string; subject: string; title: string; chars: number; status: string; sessionId: string }>) {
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
    const matches = notes.filter((n) => normTitleLocal(n.title) === normTitleLocal(title))
    const note = matches.length === 1 ? matches[0] : undefined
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
    return { title, stages, noteId: note?.id, ambiguous: matches.length > 1 }
  }

  importSummary() {
    const core = this.core()
    const job = core.readJsonSafe(this.paths.importJobPath, null) as any
    const status = core.readJsonSafe(this.paths.importStatusPath, null) as any
    const sameJob = Boolean(job?.id && status?.jobId === job.id)
    const results = (sameJob ? status?.results ?? [] : []) as any[]
    return {
      jobId: job?.id ?? '',
      hasJob: Boolean(job),
      cancel: Boolean(job?.cancel),
      collection: job?.collection ?? null,
      total: job?.episodes?.length ?? 0,
      state: sameJob ? status?.state ?? 'running' : job ? 'pending' : 'idle',
      done: sameJob ? status?.done ?? 0 : 0,
      current: sameJob ? status?.current ?? null : null,
      results: results.slice(-20),
      errors: sameJob ? results.filter((r) => !r?.ok && !r?.skipped).length : 0,
      startedAt: sameJob ? status?.startedAt ?? 0 : 0,
      updatedAt: sameJob ? status?.updatedAt ?? 0 : 0,
      lastError: sameJob ? status?.lastError ?? '' : '',
      engineFresh: this.engineFresh(this.readEngine()),
    }
  }

  async snapshot() {
    this.core().ensureDir(this.paths.stateDir)
    const control = this.pruneDoneRequests()
    const engine = this.readEngine()
    const summary = this.notesSummary()
    const events = this.recentEvents(40)
    const foreground = await this.readForeground()
    const fresh = this.engineFresh(engine)
    const online = fresh || (await this.engineOnline())
    return {
      at: Date.now(),
      control,
      engine: { raw: engine, fresh },
      engineOnline: online,
      state: online ? (fresh ? (control.enabled ? 'running' : 'paused') : 'online') : 'offline',
      foreground,
      events,
      pipeline: this.pipelineView(events, summary.notes),
      import: this.importSummary(),
      notes: summary,
      env: {
        outputDir: this.paths.outputDir,
        manualsDir: this.paths.manualsDir,
        notesDir: this.paths.notesDir,
        dshGui: this.paths.dshGui,
      },
    }
  }

  /* ── 笔记 ── */

  getNote(id: string) {
    const core = this.core()
    const note = (core.listNotes(this.paths.manualsDir) as any[]).find((n) => n.id === id)
    if (!note) throw new Error('笔记不存在')
    return { ok: true, note }
  }

  async noteAction(id: string, body: Record<string, unknown>) {
    const core = this.core()
    const note = (core.listNotes(this.paths.manualsDir) as any[]).find((n) => n.id === id)
    if (!note) throw new Error('笔记不存在')
    const action = typeof body.action === 'string' ? body.action : ''
    if (action === 'edit') {
      let enginePaused = false
      const result = await this.withEnginePaused(async (ctx) => {
        enginePaused = ctx.paused
        return core.saveNoteBody(this.noteView(), {
          subject: note.subject,
          title: note.title,
          body: typeof body.body === 'string' ? body.body : '',
        })
      })
      if (!result.ok) throw new Error(result.error || '保存失败')
      return { ...result, enginePaused }
    }
    if (action === 'recategorize') {
      const result = await this.withEnginePaused(async () =>
        core.recategorizeNote(this.noteView(), {
          subject: note.subject,
          title: note.title,
          toSubject: typeof body.subject === 'string' ? body.subject : '',
          create: body.create === true,
        }),
      )
      if (!result.ok) throw Object.assign(new Error(result.error || '移动失败'), { result })
      return result
    }
    if (action === 'delete') {
      const result = await this.withEnginePaused(async () => core.deleteNote(this.noteView(), { subject: note.subject, title: note.title }))
      if (!result.ok) throw new Error(result.error || '删除失败')
      return result
    }
    if (action === 'redeliver') {
      const control = this.readControl()
      const existing = control.requests.find(
        (req: any) =>
          req &&
          req.type === 'redeliver' &&
          req.subject === note.subject &&
          normTitleLocal(String(req.title ?? '')) === normTitleLocal(note.title),
      )
      if (existing) {
        return {
          ok: true,
          queued: true,
          duplicate: true,
          message: '这篇笔记已在重新投递队列中，无需重复提交',
        }
      }
      const request = { id: 'r-' + Date.now(), type: 'redeliver', subject: note.subject, title: note.title, at: Date.now() }
      this.writeControl({ requests: [...control.requests, request] })
      const online = this.engineFresh(this.readEngine()) || (await this.engineOnline())
      return {
        ok: true,
        queued: true,
        online,
        message: online ? '已排入队列，引擎下一个心跳周期（≤2s）执行' : '引擎离线：已排入队列，启动引擎后自动执行',
      }
    }
    throw new Error('未知操作：' + action)
  }

  /* ── 批量导入 ── */

  async resolveImport(input: string) {
    const resolved = (await this.bili().resolveInput(input)) as any
    if (!resolved.ok) return resolved
    const core = this.core()
    const known = new Set<string>()
    for (const note of core.listNotes(this.paths.manualsDir) as any[]) known.add(core.noteKey(note.subject, note.title))
    const episodes = markImported(resolved.episodes ?? [], known, (t) => core.normTitle(t))
    const collection = resolved.collection || { title: '', kind: 'single', count: episodes.length }
    const defaultSelected = defaultSelection(episodes, collection)
    return {
      ok: true,
      source: resolved.source,
      collection: { ...collection, count: episodes.length },
      episodes,
      defaultSelected,
      limits: { defaultMax: IMPORT_DEFAULT_MAX, hardMax: IMPORT_HARD_MAX },
      engineFresh: this.engineFresh(this.readEngine()),
    }
  }

  retryImport(jobId: string, maxEpisodes: number) {
    const core = this.core()
    const job = core.readJsonSafe(this.paths.importJobPath, null)
    const status = core.readJsonSafe(this.paths.importStatusPath, null)
    if (!jobId || job?.id !== jobId || status?.jobId !== jobId) throw new Error('原任务已更换，请刷新进度')
    if (!['done', 'error', 'cancelled'].includes(status.state)) throw new Error('原任务尚未结束')
    if (!Array.isArray(status.results) || !Array.isArray(job.episodes) || !job.collection?.kind)
      throw new Error('原任务信息不完整，请重新解析原链接')
    const failed = new Set<number>()
    for (const row of status.results) {
      if (row?.ok === false && !row.skipped) failed.add(row.index)
    }
    if (!failed.size) throw new Error('没有可重试的失败集')
    const episodes = job.episodes.filter((ep: { index: number }) => failed.has(ep?.index))
    for (const ep of episodes) {
      if (!Number.isInteger(ep.index) || !failed.delete(ep.index) || !ep.bvid ||
          (job.collection.kind === 'multipart' && !ep.cid))
        throw new Error('无法确认原分集，请重新解析原链接')
    }
    if (failed.size) throw new Error('原任务缺少分集，请重新解析原链接')
    return this.startImport({ episodes, maxEpisodes, collection: job.collection, autoDeliver: job.options?.autoDeliver })
  }

  startImport(body: Record<string, unknown>) {
    const episodes = Array.isArray(body.episodes) ? (body.episodes as Array<Record<string, unknown>>) : []
    if (episodes.length === 0) throw new Error('没有勾选任何一集')
    const maxEpisodes = Math.min(IMPORT_HARD_MAX, Math.max(1, Number(body.maxEpisodes) || IMPORT_DEFAULT_MAX))
    if (episodes.length > maxEpisodes) {
      throw new Error(`本次最多导入 ${maxEpisodes} 集，你勾选了 ${episodes.length} 集；请减少勾选或调高上限。`)
    }
    const missing = episodes.filter((episode) => !episode || typeof episode.bvid !== 'string' || episode.bvid.trim() === '').length
    if (missing > 0) throw new Error(`有 ${missing} 集缺少 bvid，无法导入，请重新解析链接。`)
    const active = this.activeImport()
    if (active) {
      throw new Error(`已有导入任务${active.state === 'pending' ? '等待执行' : '进行中'}（${active.done}/${active.total} 集），请等待完成或先取消。`)
    }
    const picked = episodes
      .map((episode, i) => ({
        index: Number(episode.index) || i + 1,
        title: typeof episode.title === 'string' ? episode.title : '',
        bvid: typeof episode.bvid === 'string' ? episode.bvid : '',
        cid: episode.cid ? Number(episode.cid) : null,
        aid: episode.aid ? Number(episode.aid) : null,
      }))
      .filter((episode) => episode.bvid !== '')
    const job = {
      id: 'imp-' + Date.now(),
      createdAt: Date.now(),
      cancel: false,
      options: { autoDeliver: body.autoDeliver === true },
      collection: body.collection && typeof body.collection === 'object' ? body.collection : { title: '', kind: 'multipart' },
      episodes: picked,
    }
    try {
      rmSync(this.paths.importStatusPath, { force: true })
    } catch {
      /* 忽略 */
    }
    this.core().atomicWrite(this.paths.importJobPath, JSON.stringify(job, null, 2) + '\n')
    return {
      ok: true,
      job: { id: job.id, total: job.episodes.length },
      queued: picked.length,
      engineFresh: this.engineFresh(this.readEngine()),
    }
  }

  cancelImport() {
    const job = this.core().readJsonSafe(this.paths.importJobPath, null) as any
    if (!job || typeof job !== 'object' || !Array.isArray(job.episodes) || !this.activeImport()) {
      throw new Error('当前没有导入任务')
    }
    job.cancel = true
    this.core().atomicWrite(this.paths.importJobPath, JSON.stringify(job, null, 2) + '\n')
    return { ok: true, message: '已请求取消：当前这一集处理完就停' }
  }

  /* ── 日志 ── */

  logs(kind: string) {
    let lines: string[] = []
    if (kind === 'poll') lines = this.tailText(this.paths.pollLog).split(/\r?\n/)
    else if (kind === 'delivery') lines = this.tailText(this.paths.deliveryLog).split(/\r?\n/)
    else if (kind === 'engine') {
      const engine = this.readEngine()
      lines = engine ? JSON.stringify(engine, null, 2).split(/\r?\n/) : []
    } else if (kind === 'app') lines = this.tailText(this.paths.appLog).split(/\r?\n/)
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    return { ok: true, kind, lines: lines.slice(-2000) }
  }

  /* ── 启动 DSH ── */

  async startEngine(): Promise<{ ok: boolean; already?: boolean; started?: boolean; message?: string; error?: string }> {
    if (!existsSync(this.paths.dshExe)) {
      return { ok: false, error: '找不到 DSH 可执行文件：' + (this.paths.dshExe || '（未自动检测到）') }
    }
    if (await this.engineOnline(true)) return { ok: true, already: true, message: '引擎已在运行' }
    const child = spawn(this.paths.dshExe, [], { detached: true, stdio: 'ignore', cwd: dirname(this.paths.dshExe) })
    child.unref()
    return { ok: true, started: true, message: '已启动 DSH Desktop，等待心跳…' }
  }

  private activeImport(): { total: number; done: number; state: string } | null {
    const core = this.core()
    const job = core.readJsonSafe(this.paths.importJobPath, null) as any
    if (!job || typeof job !== 'object' || !Array.isArray(job.episodes) || job.episodes.length === 0 || job.cancel) return null
    const status = core.readJsonSafe(this.paths.importStatusPath, null) as any
    const sameJob = Boolean(job.id && status?.jobId === job.id)
    const state = sameJob ? String(status?.state ?? 'running') : 'pending'
    if (state !== 'running' && state !== 'pending') return null
    const updatedAt = sameJob ? Number(status?.updatedAt) || 0 : Number(job.createdAt) || 0
    const recent = Date.now() - updatedAt < 10 * 60000 || this.engineFresh(this.readEngine())
    if (!recent) return null
    return {
      total: job.episodes.length,
      done: sameJob ? Number(status?.done) || 0 : 0,
      state,
    }
  }
}

function normTitleLocal(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}
