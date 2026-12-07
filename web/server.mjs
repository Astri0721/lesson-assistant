#!/usr/bin/env node
/**
 * 课程助手控制台 · 本地服务（零依赖）
 *
 * 职责：
 *   1) 提供单页控制台（web/public/index.html）与 JSON API；
 *   2) 读写控制文件 .state/app-control.json（面板 = 唯一写者）；
 *   3) 读 .state/engine.json（DSH 内桥接插件写的心跳/生效值）；
 *   4) 引擎离线时直接改笔记文件（此时没有并发写者），在线时先暂停引擎再改。
 *
 * 启动：node web/server.mjs [--port 43130] [--no-open]
 * 仅监听 127.0.0.1。
 */

import { createServer } from 'node:http'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as core from '../shared/notes-core.mjs'
import * as bili from '../shared/bili.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const PUBLIC = join(HERE, 'public')

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i === -1 || i === process.argv.length - 1 ? fallback : process.argv[i + 1]
}

const config = {
  port: Number(arg('--port', process.env.PANEL_PORT || '43130')),
  root: ROOT,
  workspace: ROOT,
  dshHome: process.env.USERPROFILE ? join(process.env.USERPROFILE, '.dsh') : '',
  dshGui: process.env.DSH_GUI || 'http://127.0.0.1:43120',
  dshExe: process.env.DSH_EXE || 'D:\Deepseek 2026\Deepseek Harness\DSH Desktop\DSH Desktop.exe',
  serializeWithEngine: true,
}
config.outputDir = join(config.root, '知识地图')
config.manualsDir = join(config.outputDir, '.state', 'manuals')
config.statePath = join(config.outputDir, '.state', 'state.json')
config.pollLog = join(config.outputDir, '.state', 'poll.log')
config.notesDir = join(config.root, '笔记中心')
config.stateDir = join(config.root, '.state')
config.ledgerPath = join(config.stateDir, 'delivered.json')
config.controlPath = join(config.stateDir, 'app-control.json')
config.enginePath = join(config.stateDir, 'engine.json')
config.deliveryLog = join(config.stateDir, 'delivery.log')
config.importJobPath = join(config.stateDir, 'import-job.json')
config.importStatusPath = join(config.stateDir, 'import-status.json')
config.foregroundScript = join(HERE, 'poll-fg.ps1')
config.foregroundOut = join(config.stateDir, 'foreground.txt')

const DEFAULTS_CONTROL = {
  version: 1,
  updatedAt: 0,
  enabled: true,
  pollIntervalMs: 15000,
  stablePolls: 2,
  bridgePollMs: 8000,
  deliverEnabled: true,
  serialization: true,
  requests: [],
}

/* ───────────────────────── 控制文件 ───────────────────────── */

function readControl() {
  const raw = core.readJsonSafe(config.controlPath, null)
  const merged = { ...DEFAULTS_CONTROL, ...(raw || {}) }
  if (!Array.isArray(merged.requests)) merged.requests = []
  return merged
}

function writeControl(patch) {
  const current = readControl()
  const next = { ...current, ...patch, version: 1, updatedAt: Date.now() }
  next.pollIntervalMs = clamp(Number(next.pollIntervalMs) || 15000, 5000, 120000)
  next.stablePolls = clamp(Number(next.stablePolls) || 2, 1, 5)
  next.bridgePollMs = clamp(Number(next.bridgePollMs) || 8000, 2000, 60000)
  next.enabled = next.enabled !== false
  next.deliverEnabled = next.deliverEnabled !== false
  next.serialization = next.serialization !== false
  core.atomicWrite(config.controlPath, JSON.stringify(next, null, 2) + '\n')
  return next
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, Math.round(value))) }

function readEngine() {
  return core.readJsonSafe(config.enginePath, null)
}

function engineFresh(engine) {
  if (!engine || typeof engine.ts !== 'number') return false
  return Date.now() - engine.ts < 20000
}

async function engineOnline() {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), 1500)
  try {
    await fetch(config.dshGui + '/', { signal: ac.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

function waitApplied(want, timeoutMs) {
  return new Promise((done) => {
    const started = Date.now()
    const tick = () => {
      const engine = readEngine()
      const applied = engine && engine.applied ? engine.applied.enabled : undefined
      if (applied === want) return done(true)
      if (Date.now() - started > timeoutMs) return done(false)
      setTimeout(tick, 300)
    }
    tick()
  })
}

/** 改笔记前先把引擎暂停（避免与 coursemap 的整文件原子写打架）。 */
async function withEnginePaused(task) {
  const control = readControl()
  const engine = readEngine()
  // 只有「桥接插件真的在报心跳」时才暂停——DSH 在线但桥接没上报时暂停毫无意义，只会白等
  if (!control.serialization || !engineFresh(engine) || control.enabled === false) {
    return await task({ paused: false })
  }
  writeControl({ enabled: false })
  // coursemap 的配置热更新要重跑一次 apply（约 3-4s）+ 心跳刷新（≤5s），等待上限给 12s
  const paused = await waitApplied(false, 12000)
  try {
    return await task({ paused })
  } finally {
    writeControl({ enabled: true })
  }
}

/* ───────────────────────── 前台窗口 ───────────────────────── */

let foregroundCache = { at: 0, value: null }
let foregroundBusy = false

function readForeground(force = false) {
  if (!force && foregroundCache.value && Date.now() - foregroundCache.at < 5000) return foregroundCache.value
  if (foregroundBusy) return foregroundCache.value
  if (!existsSync(config.foregroundScript)) return null
  foregroundBusy = true
  try {
    core.ensureDir(config.stateDir)
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', config.foregroundScript, '-OutFile', config.foregroundOut], { timeout: 8000, windowsHide: true, stdio: 'ignore' })
    const txt = existsSync(config.foregroundOut) ? readFileSync(config.foregroundOut, 'utf8').replace(/^\uFEFF/, '') : ''
    const title = (txt.match(/^TITLE=(.*)$/m) || [])[1] || ''
    const proc = (txt.match(/^PROC=(.*)$/m) || [])[1] || ''
    const value = { title: String(title).trim(), proc: String(proc).trim(), at: Date.now() }
    foregroundCache = { at: Date.now(), value }
    return value
  } catch {
    return foregroundCache.value
  } finally {
    foregroundBusy = false
  }
}

/* ───────────────────────── 日志解析 ───────────────────────── */

function tailText(file, maxBytes = 65536) {
  if (!existsSync(file)) return ''
  const size = statSync(file).size
  const start = Math.max(0, size - maxBytes)
  try {
    const buf = readFileSync(file)
    let slice = buf.subarray(start)
    if (slice.includes(10)) slice = slice.subarray(slice.indexOf(10) + 1)
    return slice.toString('utf8')
  } catch { return '' }
}

/** 把 poll.log 的一行解析成结构化事件。 */
function parsePollLine(line) {
  const m = /^\[([^\]]+)\]\s+(.*)$/.exec(line)
  if (!m) return null
  const at = m[1]
  const rest = m[2]
  let mm
  if ((mm = /^fg proc=(\S*) title=(.*)$/.exec(rest))) return { at, kind: 'fg', proc: mm[1], title: unquote(mm[2]) }
  if ((mm = /^browser proc=(\S*) cleaned=(.*)$/.exec(rest))) return { at, kind: 'browser', proc: mm[1], title: unquote(mm[2]) }
  if ((mm = /^classify title=(.*?) result=(.*)$/.exec(rest))) return { at, kind: 'classify', title: unquote(mm[1]), result: safeJson(mm[2]) }
  if ((mm = /^bili content title=(.*?) bvid=(\S*) danmaku=(\d+) comments=(\d+) transcript=(\d+)/.exec(rest))) {
    return { at, kind: 'fetch', title: unquote(mm[1]), bvid: mm[2], danmaku: Number(mm[3]), comments: Number(mm[4]), transcript: Number(mm[5]) }
  }
  if ((mm = /^bili fetch error title=(.*?) msg=(.*)$/.exec(rest))) return { at, kind: 'fetchError', title: unquote(mm[1]), message: mm[2] }
  if ((mm = /^(error|startup docx error) (.*)$/.exec(rest))) return { at, kind: 'error', message: rest }
  return null
}

function unquote(text) {
  const s = String(text || '').trim()
  if (s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s) } catch { return s.slice(1, -1) }
  }
  return s
}

function safeJson(text) {
  try { return JSON.parse(text) } catch { return String(text || '') }
}

function recentEvents(limit = 40) {
  const lines = tailText(config.pollLog).split(/\r?\n/).filter(Boolean)
  const events = []
  for (const line of lines) {
    const ev = parsePollLine(line)
    if (ev) events.push(ev)
  }
  return events.slice(-limit).reverse()
}

/* ───────────────────────── 快照 ───────────────────────── */

function notesSummary() {
  const notes = core.listNotes(config.manualsDir)
  const ledger = core.readLedger(config.ledgerPath)
  const state = core.readCourseState(config.statePath)
  const subjects = Object.keys(state.subjects || {}).map((subject) => {
    const videos = (state.subjects[subject] && state.subjects[subject].videos) || []
    const docx = join(config.outputDir, subject, '学习手册.docx')
    let docxInfo = null
    try {
      const st = statSync(docx)
      docxInfo = { exists: true, bytes: st.size, updatedAt: Math.round(st.mtimeMs) }
    } catch { docxInfo = { exists: false } }
    return { subject, videos: videos.length, notes: notes.filter((n) => n.subject === subject).length, docx: docxInfo }
  })
  const counts = { delivered: 0, baseline: 0, failed: 0, gaveup: 0 }
  for (const entry of Object.values(ledger.notes || {})) {
    if (counts[entry.status] !== undefined) counts[entry.status] += 1
  }
  return {
    subjects,
    notes: notes.map((n) => ({
      id: n.id, subject: n.subject, title: n.title, hash: n.hash, chars: n.chars,
      status: (ledger.notes[n.id] || {}).status || 'pending',
      sessionId: (ledger.notes[n.id] || {}).sessionId || '',
      updatedAt: n.manualUpdatedAt,
    })),
    ledger: { total: Object.keys(ledger.notes).length, counts, primed: ledger.primed },
  }
}

/** 面板是控制文件的唯一写者，所以「已执行的请求」也由面板回收（桥接只把结果写进 engine.done）。 */
function pruneDoneRequests() {
  const control = readControl()
  if (!Array.isArray(control.requests) || control.requests.length === 0) return control
  const engine = readEngine()
  const done = new Set(Array.isArray(engine && engine.done) ? engine.done : [])
  const pending = control.requests.filter((req) => !done.has(req && req.id))
  if (pending.length === control.requests.length) return control
  return writeControl({ requests: pending })
}

const BROWSER_PROCS = new Set(['chrome', 'msedge', 'edge', 'firefox', 'slbrowser', '360chrome', '360se', '360browser', 'qqbrowser', 'sogouexplorer', 'maxthon', 'ucbrowser', 'quark', 'chromium', 'brave', 'opera', 'vivaldi', 'bilibili', '哔哩哔哩'])

function isBrowserProc(proc) {
  return BROWSER_PROCS.has(String(proc || '').toLowerCase().replace(/\.exe$/, ''))
}

function pipelineView(events, notes) {
  // 只看最近 30 分钟的事件：否则昨天浏览过的一个网页标题会被当成「当前视频」展示（观感 bug）
  const cutoff = Date.now() - 30 * 60000
  const recent = (e) => {
    const at = Date.parse(e && e.at ? e.at : '')
    return Number.isFinite(at) && at >= cutoff
  }
  // 优先用「真正进入处理流程」的事件（browser/classify），否则才退回到「前台是浏览器」的观察行
  const latest = events.find((e) => (e.kind === 'classify' || e.kind === 'browser') && e.title && recent(e)) ||
    events.find((e) => e.kind === 'fg' && e.title && isBrowserProc(e.proc) && recent(e))
  const title = latest && latest.title ? latest.title : ''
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
    const result = classify.result && typeof classify.result === 'object' ? classify.result : {}
    stages[1].detail = result.isCourse === false ? '非课程，已忽略' : '学科：' + (result.subject || '?')
  }
  const fetch = events.find((e) => e.kind === 'fetch' && e.title === title)
  if (fetch) {
    stages[2].done = true
    stages[2].detail = 'bvid ' + fetch.bvid + ' · 弹幕 ' + fetch.danmaku + ' · 评论 ' + fetch.comments
  } else if (events.some((e) => e.kind === 'fetchError' && e.title === title)) {
    stages[2].detail = '抓取失败（仅用标题总结）'
  }
  const note = notes.find((n) => core.normTitle(n.title) === core.normTitle(title))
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

/* ───────────────────────── 批量导入（合辑/分P） ───────────────────────── */

const IMPORT_DEFAULT_MAX = 20
const IMPORT_HARD_MAX = 60

function readImportJob() {
  const job = core.readJsonSafe(config.importJobPath, null)
  if (job && typeof job === 'object' && Array.isArray(job.episodes)) return job
  return null
}

function readImportStatus() {
  const status = core.readJsonSafe(config.importStatusPath, null)
  if (status && typeof status === 'object' && typeof status.jobId === 'string') return status
  return null
}

/** 已存在的笔记标题集合（按学科+标题归一化），用于标记「已导入」并默认不勾选。 */
function existingNoteKeys() {
  const keys = new Set()
  for (const note of core.listNotes(config.manualsDir)) keys.add(core.noteKey(note.subject, note.title))
  return keys
}

function importSummary() {
  const job = readImportJob()
  const status = readImportStatus()
  const sameJob = Boolean(job && status && status.jobId === job.id)
  return {
    jobId: job ? job.id : '',
    hasJob: Boolean(job),
    cancel: Boolean(job && job.cancel),
    collection: job && job.collection ? job.collection : null,
    total: job ? job.episodes.length : 0,
    state: sameJob ? status.state : (job ? 'pending' : 'idle'),
    done: sameJob ? status.done : 0,
    current: sameJob && status.current ? status.current : null,
    results: sameJob ? (status.results || []).slice(-20) : [],
    errors: sameJob ? (status.results || []).filter((r) => !r.ok).length : 0,
    startedAt: sameJob ? status.startedAt : 0,
    updatedAt: sameJob ? status.updatedAt : 0,
    lastError: sameJob ? status.lastError : '',
    engineFresh: engineFresh(readEngine()),
  }
}

async function snapshot() {
  const control = pruneDoneRequests()
  const engine = readEngine()
  const notes = notesSummary()
  const events = recentEvents(40)
  const fg = readForeground()
  const online = engineFresh(engine) || (await engineOnline())
  return {
    at: Date.now(),
    control,
    engine: { raw: engine, fresh: engineFresh(engine) },
    engineOnline: online,
    state: online
      ? (engineFresh(engine) ? (control.enabled ? 'running' : 'paused') : 'online')
      : 'offline',
    foreground: fg,
    events,
    pipeline: pipelineView(events, notes.notes),
    import: importSummary(),
    notes: notes,
    env: {
      outputDir: config.outputDir,
      manualsDir: config.manualsDir,
      notesDir: config.notesDir,
      python: pythonPath,
      md2docx: md2docxPath,
      dshGui: config.dshGui,
    },
  }
}

/* ───────────────────────── HTTP ───────────────────────── */

function sendJson(res, code, value) {
  const body = JSON.stringify(value)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(body)
}

function readBody(req) {
  return new Promise((done, fail) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > 4 * 1024 * 1024) fail(new Error('请求体过大'))
    })
    req.on('end', () => {
      if (!data) return done({})
      try { done(JSON.parse(data)) } catch (error) { fail(new Error('JSON 解析失败：' + error.message)) }
    })
    req.on('error', fail)
  })
}

function originAllowed(req) {
  const origin = req.headers.origin
  if (!origin) return true
  return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
}

const view = {
  get manualsDir() { return config.manualsDir },
  get notesDir() { return config.notesDir },
  get statePath() { return config.statePath },
  get ledgerPath() { return config.ledgerPath },
  get outputDir() { return config.outputDir },
  get python() { return pythonPath },
  get md2docx() { return md2docxPath },
}

let pythonPath = core.findPython()
let md2docxPath = core.resolveMd2docx({ dshHome: config.dshHome, workspace: config.workspace })

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const path = url.pathname
  try {
    if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
      const file = join(PUBLIC, 'index.html')
      if (!existsSync(file)) return sendJson(res, 500, { ok: false, error: '缺少 web/public/index.html' })
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(readFileSync(file))
    }
    if (req.method === 'GET' && path === '/api/health') {
      return sendJson(res, 200, { ok: true, version: 1, port: config.port })
    }
    if (req.method === 'GET' && path === '/api/state') {
      return sendJson(res, 200, await snapshot())
    }
    if (req.method === 'GET' && path === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      })
      res.write('retry: 2000\n\n')
      sseClients.add(res)
      const push = async () => {
        try {
          const data = await snapshot()
          if (!sseClients.has(res)) return
          res.write('data: ' + JSON.stringify(data) + '\n\n')
        } catch { /* 忽略单次失败 */ }
      }
      await push()
      const timer = setInterval(push, 3000)
      req.on('close', () => {
        clearInterval(timer)
        sseClients.delete(res)
      })
      return
    }
    if (req.method === 'GET' && path === '/api/logs') {
      const kind = url.searchParams.get('kind') || 'poll'
      const file = kind === 'delivery' ? config.deliveryLog : kind === 'engine' ? config.enginePath : config.pollLog
      const lines = tailText(file, 120000).split(/\r?\n/).filter(Boolean).slice(-200)
      return sendJson(res, 200, { ok: true, kind, lines })
    }
    if (req.method === 'POST' && !originAllowed(req)) {
      return sendJson(res, 403, { ok: false, error: '拒绝跨站写入' })
    }
    if (req.method === 'POST' && path === '/api/control') {
      const body = await readBody(req)
      const patch = {}
      for (const key of ['enabled', 'pollIntervalMs', 'stablePolls', 'bridgePollMs', 'deliverEnabled', 'serialization']) {
        if (Object.hasOwn(body, key)) patch[key] = body[key]
      }
      const control = writeControl(patch)
      return sendJson(res, 200, { ok: true, control })
    }
    if (req.method === 'POST' && path === '/api/import/resolve') {
      const body = await readBody(req)
      const resolved = await bili.resolveInput(String(body.input || ''))
      if (!resolved.ok) return sendJson(res, 200, resolved)
      const known = existingNoteKeys()
      const episodes = resolved.episodes.map((episode) => {
        const title = String(episode.title || '')
        const clean = title.replace(/^(P|p)\d+[\s.、:：-]*/, '').trim() || title
        const imported = [...known].some((key) => key.endsWith('#' + core.normTitle(clean)) || key.endsWith('#' + core.normTitle(title)))
        return { ...episode, imported }
      })
      const collection = resolved.collection || { title: '', kind: 'single', count: episodes.length }
      const defaultSelected = []
      if (collection.kind === 'multipart') {
        const currentPage = Number(collection.currentPage) || 0
        if (currentPage > 0 && episodes.some((e) => e.index === currentPage)) defaultSelected.push(currentPage)
        else for (const episode of episodes.filter((e) => !e.imported).slice(0, 5)) defaultSelected.push(episode.index)
      } else {
        for (const episode of episodes.filter((e) => !e.imported)) defaultSelected.push(episode.index)
      }
      return sendJson(res, 200, {
        ok: true,
        source: resolved.source,
        collection: { ...collection, count: episodes.length },
        episodes,
        defaultSelected: defaultSelected.slice(0, IMPORT_DEFAULT_MAX),
        limits: { defaultMax: IMPORT_DEFAULT_MAX, hardMax: IMPORT_HARD_MAX },
        engineFresh: engineFresh(readEngine()),
      })
    }
    if (req.method === 'POST' && path === '/api/import/start') {
      const body = await readBody(req)
      const episodes = Array.isArray(body.episodes) ? body.episodes : []
      if (episodes.length === 0) return sendJson(res, 400, { ok: false, error: '没有勾选任何一集' })
      const maxEpisodes = Math.min(IMPORT_HARD_MAX, Math.max(1, Number(body.maxEpisodes) || IMPORT_DEFAULT_MAX))
      const picked = episodes.slice(0, maxEpisodes).map((episode, i) => ({
        index: Number(episode.index) || i + 1,
        title: String(episode.title || ''),
        bvid: String(episode.bvid || ''),
        cid: episode.cid ? Number(episode.cid) : null,
        aid: episode.aid ? Number(episode.aid) : null,
      })).filter((episode) => episode.bvid !== '')
      if (picked.length === 0) return sendJson(res, 400, { ok: false, error: '勾选的集缺少 bvid' })
      const job = {
        id: 'imp-' + Date.now(),
        createdAt: Date.now(),
        cancel: false,
        options: { autoDeliver: body.autoDeliver === true },
        collection: body.collection && typeof body.collection === 'object' ? body.collection : { title: '', kind: 'multipart' },
        episodes: picked,
      }
      try { rmSync(config.importStatusPath, { force: true }) } catch { /* 忽略 */ }
      core.atomicWrite(config.importJobPath, JSON.stringify(job, null, 2) + '\n')
      return sendJson(res, 200, { ok: true, job: { id: job.id, total: job.episodes.length }, queued: picked.length, engineFresh: engineFresh(readEngine()) })
    }
    if (req.method === 'POST' && path === '/api/import/cancel') {
      const job = readImportJob()
      if (!job) return sendJson(res, 400, { ok: false, error: '当前没有导入任务' })
      job.cancel = true
      core.atomicWrite(config.importJobPath, JSON.stringify(job, null, 2) + '\n')
      return sendJson(res, 200, { ok: true, message: '已请求取消：当前这一集处理完就停' })
    }
    if (req.method === 'POST' && path === '/api/engine/start') {
      if (!existsSync(config.dshExe)) return sendJson(res, 200, { ok: false, error: '找不到 DSH 可执行文件：' + config.dshExe })
      if (await engineOnline()) return sendJson(res, 200, { ok: true, already: true, message: '引擎已在运行' })
      const child = spawn(config.dshExe, [], { detached: true, stdio: 'ignore', cwd: dirname(config.dshExe) })
      child.unref()
      return sendJson(res, 200, { ok: true, started: true, message: '已启动 DSH Desktop，等待心跳…' })
    }
    if (req.method === 'GET' && path.startsWith('/api/notes/') && path.split('/').length === 4) {
      const id = decodeURIComponent(path.split('/')[3])
      const note = core.listNotes(config.manualsDir).find((n) => n.id === id)
      if (!note) return sendJson(res, 404, { ok: false, error: '笔记不存在' })
      return sendJson(res, 200, { ok: true, note })
    }
    if (req.method === 'POST' && path.startsWith('/api/notes/')) {
      const id = decodeURIComponent(path.split('/')[3])
      const note = core.listNotes(config.manualsDir).find((n) => n.id === id)
      if (!note) return sendJson(res, 404, { ok: false, error: '笔记不存在' })
      const body = await readBody(req)
      const action = String(body.action || '')
      if (action === 'edit') {
        let enginePaused = false
        const result = await withEnginePaused(async (context) => {
          enginePaused = context.paused
          return core.saveNoteBody(view, { subject: note.subject, title: note.title, body: String(body.body || '') })
        })
        return sendJson(res, result.ok ? 200 : 400, { ...result, enginePaused })
      }
      if (action === 'recategorize') {
        const result = await withEnginePaused(async () => core.recategorizeNote(view, {
          subject: note.subject,
          title: note.title,
          toSubject: String(body.subject || ''),
          create: body.create === true,
        }))
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      if (action === 'delete') {
        const result = await withEnginePaused(async () => core.deleteNote(view, { subject: note.subject, title: note.title }))
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      if (action === 'redeliver') {
        const control = readControl()
        const request = { id: 'r-' + Date.now(), type: 'redeliver', subject: note.subject, title: note.title, at: Date.now() }
        writeControl({ requests: control.requests.concat([request]) })
        const online = engineFresh(readEngine()) || (await engineOnline())
        return sendJson(res, 200, {
          ok: true,
          queued: true,
          online,
          message: online ? '已排入队列，引擎下一个心跳周期（≤2s）执行' : '引擎离线：已排入队列，启动引擎后自动执行',
        })
      }
      return sendJson(res, 400, { ok: false, error: '未知操作：' + action })
    }
    if (req.method === 'GET' && path === '/api/foreground') {
      return sendJson(res, 200, { ok: true, foreground: readForeground(true) })
    }
    return sendJson(res, 404, { ok: false, error: '未找到：' + path })
  } catch (error) {
    return sendJson(res, 500, { ok: false, error: core.errText(error) })
  }
})

const sseClients = new Set()

server.listen(config.port, '127.0.0.1', () => {
  core.ensureDir(config.stateDir)
  try { writeFileSync(join(config.stateDir, 'panel.pid'), String(process.pid), 'utf8') } catch { /* 忽略 */ }
  console.log('[课程助手面板] http://127.0.0.1:' + config.port)
  console.log('[课程助手面板] 工作区 ' + config.root)
  console.log('[课程助手面板] 手册源 ' + config.manualsDir)
  console.log('[课程助手面板] python ' + (pythonPath || '（未找到）') + ' / md2docx ' + (md2docxPath || '（未找到）'))
  if (!process.argv.includes('--no-open')) openBrowser('http://127.0.0.1:' + config.port)
})

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error('[课程助手面板] 端口 ' + config.port + ' 已被占用：面板可能已在运行（' + 'http://127.0.0.1:' + config.port + '）')
  } else {
    console.error('[课程助手面板] 启动失败：' + core.errText(error))
  }
  process.exit(1)
})

function openBrowser(url) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  } catch { /* 忽略 */ }
}

process.on('exit', () => {
  try { rmSync(join(config.stateDir, 'panel.pid'), { force: true }) } catch { /* 忽略 */ }
})
