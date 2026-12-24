/**
 * dsh-course-notes — 课程笔记自动交付桥
 *
 * 职责（只做一件事）：
 *   dsh-video-coursemap 把每节课的知识笔记追加进
 *   <outputDir>/.state/manuals/<学科>.md；本插件定时读取这些手册，
 *   按内容哈希识别「新增笔记」，然后
 *     1) 在笔记中心落一份单篇 Markdown 笔记；
 *     2) 调 dsh-memory-evolve 的 de_session 工具新建一个 DSH 会话，
 *        把「2 行任务说明 + 笔记原文」作为首条消息投递进去
 *        （= 出现在新会话的对话框里，左侧会话列表可见、可接管）。
 *
 * 设计约束：
 *  - 零第三方依赖，只用 node 内置模块；
 *  - 不改 dsh-video-coursemap / dsh-memory-evolve 的源码（只消费它们的文件与工具）；
 *  - 幂等：按 (学科 + 标题 + 正文) 的 sha256 前 16 位去重，重启、重复追加都不会重复开会话；
 *  - 失败不丢数据：台账记 failed/gaveup，笔记留在待交付队列，只记日志不刷屏。
 */

import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHARED_DIR = join(PLUGIN_ROOT, 'shared')

export const name = 'dsh-course-notes'
// 只声明 tools：de_session / de_channel_send 都是 memory-evolve 注册到全局层的工具，
// tools.get(name)（省略 scope = 全局视图）即可取到；agentDefaultModel 用 ctx.get 安全读取。
export const inject = ['tools', 'llm']

export const DEFAULTS = {
  // coursemap 的笔记源目录（<outputDir>/.state/manuals）
  manualsDir: join(homedir(), '课程知识地图', '.state', 'manuals'),
  // 单篇笔记落地目录
  notesDir: join(homedir(), '课程笔记'),
  // 台账与日志目录；null -> <notesDir>/../.state
  stateDir: null,
  profileDir: join(homedir(), '.dsh', 'profiles', 'web'),
  // 新会话的工作目录；null -> <notesDir>/..
  deliverCwd: null,
  // 轮询间隔（毫秒）
  pollMs: 8000,
  // 手册文件 mtime 距今小于此值时跳过本轮（避免读到 coursemap 整文件原子写的中途态）
  settleMs: 1500,
  // 是否自动交付（关掉后只剩「落笔记文件」，仍可用工具手动交付）
  deliverEnabled: true,
  // 首次启动是否把已有笔记回灌成会话（默认 false：只记为 baseline，不建会话）
  deliverExisting: false,
  // 每轮最多交付几个会话（防一口气看一节课时批量开会话）
  maxDeliverPerPoll: 1,
  // 单份笔记交付失败重试上限，达到后置 gaveup 不再重试
  retryLimit: 3,
  // 交付成功后发一条网页站内通知（de_channel_send channels=web，缺失则静默跳过）
  notifyWeb: true,
  // 新会话名称前缀
  sessionTitlePrefix: '课程笔记 · ',
  // 新会话别名取学科名（memory-evolve 别名上限 10 字）
  aliasFromSubject: true,
  // 共用模块默认随插件包发布（scripts/build-plugin.mjs 会把它们打成自包含 ESM）
  notesCoreUrl: pathToFileURL(join(SHARED_DIR, 'notes-core.mjs')).href,
  biliCoreUrl: pathToFileURL(join(SHARED_DIR, 'bili.mjs')).href,
  highlightCoreUrl: pathToFileURL(join(SHARED_DIR, 'highlight.mjs')).href,
  // 批量导入：单次 LLM 最大 token / 每导入几集重建一次 Word
  // importMaxTokens 覆盖「思考 + 正文」总量：思考型模型(reasoningEffort=high)会先吃光预算、正文(text-delta)产不出 → 空响应
  importMaxTokens: 8192,
  importRegenerateEvery: 5,
  // 批量导入 LLM 的思考强度（off/low/high/max）：笔记总结不需要深度思考，low 更快更稳
  importReasoningEffort: 'low',
  // coursemap 的输出目录（批量导入重建 Word 时用；null → 从 manualsDir 推）
  outputDir: null,
}

const NUMERIC_KEYS = ['pollMs', 'settleMs', 'maxDeliverPerPoll', 'retryLimit']
const BOOLEAN_KEYS = ['deliverEnabled', 'deliverExisting', 'notifyWeb', 'aliasFromSubject']
const STRING_KEYS = ['manualsDir', 'notesDir', 'profileDir']

function resolveConfig(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dsh-course-notes: 配置必须是对象')
  }
  const config = { ...DEFAULTS }
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (!(key in DEFAULTS)) throw new Error('dsh-course-notes: 未知配置项 "' + key + '"')
    config[key] = value
  }
  for (const key of NUMERIC_KEYS) {
    const v = config[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      throw new Error('dsh-course-notes: ' + key + ' 必须是非负数')
    }
  }
  if (config.pollMs < 1000) throw new Error('dsh-course-notes: pollMs 不得小于 1000')
  if (config.maxDeliverPerPoll < 1) throw new Error('dsh-course-notes: maxDeliverPerPoll 至少为 1')
  if (config.retryLimit < 1) throw new Error('dsh-course-notes: retryLimit 至少为 1')
  for (const key of BOOLEAN_KEYS) {
    if (typeof config[key] !== 'boolean') throw new Error('dsh-course-notes: ' + key + ' 必须是布尔值')
  }
  for (const key of STRING_KEYS) {
    if (typeof config[key] !== 'string' || config[key].trim() === '') {
      throw new Error('dsh-course-notes: ' + key + ' 必须是非空字符串')
    }
  }
  if (config.stateDir !== null && (typeof config.stateDir !== 'string' || config.stateDir.trim() === '')) {
    throw new Error('dsh-course-notes: stateDir 必须是 null 或非空字符串')
  }
  if (config.deliverCwd !== null && (typeof config.deliverCwd !== 'string' || config.deliverCwd.trim() === '')) {
    throw new Error('dsh-course-notes: deliverCwd 必须是 null 或非空字符串')
  }
  for (const key of ['sessionTitlePrefix']) {
    if (typeof config[key] !== 'string') throw new Error('dsh-course-notes: ' + key + ' 必须是字符串')
  }
  for (const key of ['notesCoreUrl', 'biliCoreUrl', 'highlightCoreUrl']) {
    if (typeof config[key] !== 'string' || config[key].trim() === '') throw new Error('dsh-course-notes: ' + key + ' 必须是非空字符串')
  }
  for (const key of ['importMaxTokens', 'importRegenerateEvery']) {
    const value = config[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error('dsh-course-notes: ' + key + ' 必须是正数')
  }
  const REASONING_EFFORTS = ['off', 'low', 'high', 'max']
  if (!REASONING_EFFORTS.includes(config.importReasoningEffort)) throw new Error('dsh-course-notes: importReasoningEffort 必须是 off/low/high/max')
  if (config.outputDir !== null && (typeof config.outputDir !== 'string' || config.outputDir.trim() === '')) {
    throw new Error('dsh-course-notes: outputDir 必须是 null 或非空字符串')
  }
  config.stateDir = config.stateDir ?? join(config.notesDir, '..', '.state')
  config.deliverCwd = config.deliverCwd ?? join(config.notesDir, '..')
  // manualsDir = <outputDir>/.state/manuals ⇒ 反推 outputDir
  config.outputDir = config.outputDir ?? dirname(dirname(config.manualsDir))
  return config
}

function ensureDir(p) { if (!existsSync(p)) mkdirSync(p, { recursive: true }) }

function atomicWrite(file, content) {
  ensureDir(dirname(file))
  // tmp 名必须每次唯一：writeEngineHeartbeat 可能从多个异步路径并发调用，
  // 同名 tmp 会让其中一个 rename 撞车（EPERM/ENOENT）
  const tmp = file + '.tmp.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8)
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, file)
}

function errText(error) {
  return error && error.message ? error.message : String(error)
}

function pad2(n) { return String(n).padStart(2, '0') }

function nowStamp() {
  const d = new Date()
  return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes())
}

function nowText() {
  return new Date().toLocaleString('zh-CN', { hour12: false })
}

function truncate(text, max) {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max) : s
}

function safeSegment(text, fallback) {
  const s = String(text || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
  return truncate(s, 60) || (fallback || '未命名')
}

function hashNote(subject, title, body) {
  return createHash('sha256').update(subject + '\n' + title + '\n' + body).digest('hex').slice(0, 16)
}

/**
 * 台账主键 = 学科 + 归一化标题。
 * ⚠️ 刻意不用内容哈希做主键：coursemap 对同一个视频重新处理时会**重新生成**笔记
 * （同标题、不同措辞），用哈希做键会把同一节课交付两次。哈希只作为「这一版内容」的留档。
 */
function noteKey(subject, title) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase()
  return String(subject || '') + '#' + t
}

/**
 * 把一份学科手册切成「每节课一段」。
 * coursemap 的写入格式：文件头（# 学科 学习手册 + 学科总览 mindmap）后，
 * 每节课以 "\n\n---\n\n" 分隔、以 "## <视频标题>" 开头。
 * 兼容两种情况：笔记正文里自己带了 "---" 分隔线（合回上一段）、
 * 文件头里带 "## 学科总览"（整段丢弃）。
 */
function splitNotes(text, subject) {
  const parts = String(text || '').split(/\n\n---\n\n/)
  const raw = []
  for (const piece of parts) {
    const t = piece.replace(/^\s+/, '').replace(/\s+$/, '')
    if (t === '') continue
    if (t.slice(0, 3) === '## ') {
      raw.push({ title: truncate(t.slice(3).split('\n')[0].trim(), 200), body: t })
    } else if (raw.length > 0) {
      raw[raw.length - 1].body = raw[raw.length - 1].body + '\n\n---\n\n' + t
    }
    // else：文件头/总览段，丢弃
  }
  const out = []
  for (const item of raw) {
    if (item.title === '' || item.title.indexOf('学科总览') !== -1) continue
    out.push({ title: item.title, body: item.body, hash: hashNote(subject, item.title, item.body) })
  }
  return out
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  ensureDir(config.notesDir)
  ensureDir(config.stateDir)

  const ledgerPath = join(config.stateDir, 'delivered.json')
  const logPath = join(config.stateDir, 'delivery.log')

  function logLine(message) {
    try { appendFileSync(logPath, '[' + new Date().toISOString() + '] ' + message + '\n', 'utf8') } catch { /* 忽略 */ }
  }

  function loadLedger() {
    try {
      const j = JSON.parse(readFileSync(ledgerPath, 'utf8'))
      if (j && typeof j === 'object' && j.notes && typeof j.notes === 'object') {
        return { version: 1, primed: j.primed === true, notes: j.notes }
      }
    } catch { /* 首次运行/文件损坏都重建 */ }
    return { version: 1, primed: false, notes: {} }
  }

  function saveLedger() {
    ledger.updatedAt = Date.now()
    atomicWrite(ledgerPath, JSON.stringify(ledger, null, 2) + '\n')
  }

  const ledger = loadLedger()
  let running = false
  let lastError = ''
  let lastRunAt = 0
  let lastDelivered = []

  /* ───────────── 控制面（课程助手面板 ↔ 桥接插件） ─────────────
   * 面板写 .state/app-control.json（唯一写者），本插件每 2s 读一次：
   *  - enabled / pollIntervalMs / stablePolls → 用 loader 热更新 coursemap 条目配置（不重启）；
   *  - bridgePollMs → 本插件扫描间隔（自适应 setTimeout）；
   *  - deliverEnabled → 是否自动投递新笔记；
   *  - requests → 一次性请求（目前只有 redeliver）。
   * 心跳 .state/engine.json 每 5s 落一次，面板据此显示「引擎侧实际生效值」。
   */
  const CONTROL_PATH = join(config.stateDir, 'app-control.json')
  const ENGINE_PATH = join(config.stateDir, 'engine.json')
  const COURSEMAP_NAME = 'dsh-video-coursemap'
  const COURSEMAP_DEFAULTS = { pollIntervalMs: 15000, stablePolls: 2 }
  const control = {
    enabled: true,
    pollIntervalMs: COURSEMAP_DEFAULTS.pollIntervalMs,
    stablePolls: 2,
    bridgePollMs: config.pollMs,
    deliverEnabled: config.deliverEnabled,
    requests: [],
  }
  const engineState = {
    coursemap: { entryFound: null },
    applied: { enabled: null, pollIntervalMs: null, at: 0 },
    lastError: '',
    guard: 'ok',
  }
  const doneRequests = []
  let syncFailures = 0
  let syncing = false
  let loopTimer = null
  let controlTimer = null

  function clamp(value, min, max) { return Math.min(max, Math.max(min, Math.round(value))) }

  function readControl() {
    let raw = null
    try { raw = JSON.parse(readFileSync(CONTROL_PATH, 'utf8')) } catch { raw = null }
    const merged = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    control.enabled = merged.enabled !== false
    control.pollIntervalMs = clamp(Number(merged.pollIntervalMs) || COURSEMAP_DEFAULTS.pollIntervalMs, 5000, 120000)
    control.stablePolls = clamp(Number(merged.stablePolls) || COURSEMAP_DEFAULTS.stablePolls, 1, 5)
    control.bridgePollMs = clamp(Number(merged.bridgePollMs) || config.pollMs, 2000, 60000)
    control.deliverEnabled = merged.deliverEnabled !== false
    control.requests = Array.isArray(merged.requests) ? merged.requests : []
    return control
  }

  /** 找到 coursemap 的 loader 条目（只能靠 loader 树，官方没有插件启用/停用 API）。 */
  function findCoursemapEntry() {
    let loader = null
    try { loader = ctx.get('loader') } catch { loader = null }
    if (!loader || typeof loader.entries !== 'function') return { loader: null, entry: null }
    for (const entry of loader.entries()) {
      const options = entry && entry.options ? entry.options : {}
      if (options.name === COURSEMAP_NAME || options.id === COURSEMAP_NAME) return { loader, entry }
    }
    return { loader, entry: null }
  }

  /** 把控制文件里的开关/间隔热写进 coursemap（幂等：值没变就不碰，避免每次重跑 apply 重生成 docx）。 */
  async function syncCoursemap() {
    if (syncing) return
    syncing = true
    try {
      const { entry } = findCoursemapEntry()
      if (!entry) {
        engineState.coursemap = { entryFound: false }
        return
      }
      const current = entry.options && entry.options.config && typeof entry.options.config === 'object' ? entry.options.config : {}
      const desired = {
        enabled: coursemapSuspend ? false : control.enabled !== false,
        pollIntervalMs: clamp(control.pollIntervalMs, 5000, 120000),
        stablePolls: clamp(control.stablePolls, 1, 5),
      }
      const already = current.enabled === desired.enabled &&
        current.pollIntervalMs === desired.pollIntervalMs &&
        current.stablePolls === desired.stablePolls
      if (!already) {
        // ⚠️ 不要在这里用 entry.update({ disabled })：那会走条目卸载/落盘路径；
        //    用插件自己的 enabled 配置项最稳（coursemap 的 observeOnce 首行就会短路）。
        await entry.update({ config: { ...current, ...desired } })
        logLine('coursemap 配置热更新 → enabled=' + desired.enabled + ' pollIntervalMs=' + desired.pollIntervalMs + ' stablePolls=' + desired.stablePolls)
      }
      engineState.applied = { enabled: desired.enabled, pollIntervalMs: desired.pollIntervalMs, at: Date.now() }
      engineState.coursemap = { entryFound: true, ...desired, outputDir: current.outputDir || '' }
      if (syncFailures > 0) logLine('coursemap 热更新恢复正常（此前失败 ' + syncFailures + ' 次）')
      syncFailures = 0
      engineState.lastError = ''
    } catch (error) {
      syncFailures += 1
      engineState.lastError = errText(error)
      logLine('coursemap 热更新失败（第 ' + syncFailures + ' 次）msg=' + engineState.lastError)
      if (syncFailures >= 3) console.warn('[dsh-course-notes] coursemap 配置热更新连续失败，已暂停重试：', engineState.lastError)
    } finally {
      syncing = false
    }
  }

  /** 护栏：loader 若把组合结果写回 profiles/web/cordis.yml，会与 bundle 补丁的 insert 冲突 → 启动快照回滚。 */
  const cordisYmlPath = join(config.profileDir, 'cordis.yml')
  let cordisSnapshot = null
  try { cordisSnapshot = readFileSync(cordisYmlPath, 'utf8') } catch { cordisSnapshot = null }
  function guardCordisYml() {
    if (cordisSnapshot === null) return
    try {
      const now = readFileSync(cordisYmlPath, 'utf8')
      if (now === cordisSnapshot) return
      // 只在「写回内容里出现了本应用补丁层 insert 的条目」时回滚——那种写回会和 bundle 补丁的
      // insert 撞成重复 id，下次启动直接失败。其它改动（GUI 里启用/停用别的插件等）原样保留，
      // 只把基线换成新内容，别把用户自己的设置改动也回滚掉。
      const risky = now.indexOf('dsh-video-coursemap') !== -1 || now.indexOf('dsh-course-notes') !== -1
      if (!risky) {
        cordisSnapshot = now
        engineState.guard = 'accepted'
        logLine('cordis.yml 被改写（不含本应用条目），已接受并更新基线')
        return
      }
      writeFileSync(cordisYmlPath, cordisSnapshot, 'utf8')
      engineState.guard = 'restored'
      logLine('⚠️ cordis.yml 被写回了本应用条目，已恢复快照（防止重复 insert 同一 id 导致启动失败）')
    } catch (error) {
      engineState.guard = 'error:' + errText(error)
    }
  }

  function writeEngineHeartbeat() {
    const payload = {
      version: 1,
      alive: true,
      profileDir: config.profileDir,
      ts: Date.now(),
      pid: process.pid,
      coursemap: engineState.coursemap,
      bridge: {
        pollMs: control.bridgePollMs,
        deliverEnabled: control.deliverEnabled,
        lastTickAt: lastRunAt,
        lastError: lastError || engineState.lastError,
        ledger: ledgerSummary(),
      },
      applied: engineState.applied,
      import: importProgress,
      done: doneRequests.slice(-50),
      cordisYmlGuard: engineState.guard,
      control: { enabled: control.enabled, pollIntervalMs: control.pollIntervalMs, stablePolls: control.stablePolls, bridgePollMs: control.bridgePollMs, deliverEnabled: control.deliverEnabled },
    }
    try { atomicWrite(ENGINE_PATH, JSON.stringify(payload, null, 2) + '\n') } catch (error) { logLine('写心跳失败 msg=' + errText(error)) }
  }

  /** 面板排队的「重新投递」：忽略台账跳过规则，直接按学科+标题再投一次会话。 */
  async function handleRequests() {
    if (!Array.isArray(control.requests) || control.requests.length === 0) return
    const known = new Set(doneRequests)
    const pending = control.requests.filter((req) => req && typeof req.id === 'string' && !known.has(req.id)).slice(0, 3)
    if (pending.length === 0) return
    const notes = collectNotes()
    for (const req of pending) {
      if (req.type !== 'redeliver') { doneRequests.push(req.id); continue }
      const note = notes.find((n) => n.subject === req.subject && normTitle(n.title) === normTitle(req.title))
      if (!note) {
        doneRequests.push(req.id)
        logLine('重新投递跳过（找不到笔记）subject=' + req.subject + ' title=' + JSON.stringify(req.title))
        continue
      }
      const outcome = await deliverOne(note)
      if (outcome.ok) {
        const key = noteKey(note.subject, note.title)
        ledger.notes[key] = {
          subject: note.subject, title: note.title, hash: note.hash,
          noteFile: ledger.notes[key] ? ledger.notes[key].noteFile || '' : '',
          status: 'delivered', attempts: ((ledger.notes[key] || {}).attempts || 0) + 1,
          sessionId: outcome.sessionId, deliveredAt: Date.now(), lastError: '',
        }
        saveLedger()
        doneRequests.push(req.id)
        logLine('手动重新投递成功 subject=' + note.subject + ' title=' + JSON.stringify(note.title) + ' sessionId=' + outcome.sessionId)
      } else {
        doneRequests.push(req.id)
        logLine('手动重新投递失败 subject=' + note.subject + ' msg=' + outcome.message)
      }
    }
  }

  /* ───────────── 批量导入：合辑 / 分P 逐集补笔记 ─────────────
   * 面板写 .state/import-job.json（episodes[] + options + cancel，唯一写者=面板）；
   * 本插件串行执行：每集 → 抓该集 cid 的弹幕 + 该视频评论 → LLM 分类 → LLM 总结
   *   → 写学科手册 + state.json + 笔记中心单篇 → 台账标记（默认 baseline，不自动开新会话）。
   * 进度写 .state/import-status.json，并同步进 engine.json 心跳。
   * 为什么不用 coursemap 的 course_map_scan：它只按标题搜索、弹幕固定取第一分P 的 cid，
   * 分P 逐集会拿到相同弹幕；批量导入必须自己带 cid 去抓。
   */
  const IMPORT_JOB_PATH = join(config.stateDir, 'import-job.json')
  const IMPORT_STATUS_PATH = join(config.stateDir, 'import-status.json')
  const importProgress = { jobId: '', state: 'idle', done: 0, total: 0, current: '', errors: 0 }
  let importRunning = false
  let coursemapSuspend = false
  let notesCorePromise = null
  let biliCorePromise = null
  let highlightCorePromise = null

  function loadSharedModule(kind) {
    const cache = kind === 'notes' ? notesCorePromise : kind === 'bili' ? biliCorePromise : highlightCorePromise
    if (cache) return cache
    const url = kind === 'notes' ? config.notesCoreUrl : kind === 'bili' ? config.biliCoreUrl : config.highlightCoreUrl
    const promise = import(url).catch((error) => {
      if (kind === 'notes') notesCorePromise = null
      else if (kind === 'bili') biliCorePromise = null
      else highlightCorePromise = null
      throw new Error('加载 ' + kind + ' 模块失败（' + url + '）：' + errText(error))
    })
    if (kind === 'notes') notesCorePromise = promise
    else if (kind === 'bili') biliCorePromise = promise
    else highlightCorePromise = promise
    return promise
  }

  function readImportJob() {
    try {
      const job = JSON.parse(readFileSync(IMPORT_JOB_PATH, 'utf8'))
      if (job && typeof job === 'object' && Array.isArray(job.episodes) && typeof job.id === 'string') return job
    } catch { /* 无任务 */ }
    return null
  }

  function readImportStatus() {
    try {
      const status = JSON.parse(readFileSync(IMPORT_STATUS_PATH, 'utf8'))
      if (status && typeof status === 'object' && typeof status.jobId === 'string') return status
    } catch { /* 忽略 */ }
    return null
  }

  function writeImportStatus(status) {
    try { atomicWrite(IMPORT_STATUS_PATH, JSON.stringify(status, null, 2) + '\n') } catch (error) { logLine('写导入进度失败 msg=' + errText(error)) }
    importProgress.jobId = status.jobId
    importProgress.state = status.state
    importProgress.done = status.done
    importProgress.total = status.total
    importProgress.current = status.current && status.current.title ? status.current.title : ''
    importProgress.errors = (status.results || []).filter((r) => !r.ok).length
  }

  function importView() {
    return {
      manualsDir: config.manualsDir,
      notesDir: config.notesDir,
      statePath: join(config.manualsDir, '..', 'state.json'),
      ledgerPath,
      outputDir: config.outputDir,
    }
  }

  function existingSubjects() {
    try {
      const state = JSON.parse(readFileSync(importView().statePath, 'utf8'))
      return Object.keys((state && state.subjects) || {})
    } catch { return [] }
  }

  /* ── LLM（与 coursemap 同源服务；模型取 agentDefaultModel 当前选择） ── */
  function llmTarget() {
    if (config.provider && config.model) return { provider: config.provider, model: config.model }
    try {
      const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
      if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') return selection
    } catch { /* 忽略 */ }
    try {
      const providers = (ctx.llm && ctx.llm.listProviders && ctx.llm.listProviders()) || []
      for (const provider of providers) {
        const modelId = (provider.models && provider.models[0] && provider.models[0].id) || provider.defaultModel || provider.model
        if (provider.id && modelId) return { provider: provider.id, model: modelId }
      }
    } catch { /* 忽略 */ }
    return null
  }

  const userMessage = (text) => ({ role: 'user', id: randomUUID(), content: [{ type: 'text', text }] })

  async function callLlm({ system, user, maxTokens }) {
    const target = llmTarget()
    if (!target) throw new Error('没有可用模型（agentDefaultModel 未选择，且没有已配置的 provider）')
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error('LLM 调用超时')), 180000)
    try {
      const stream = ctx.llm.stream({
        provider: target.provider,
        model: target.model,
        system,
        messages: [userMessage(user)],
        maxTokens: maxTokens || config.importMaxTokens,
        reasoningEffort: config.importReasoningEffort,
        signal: ac.signal,
      })
      let text = ''
      const kinds = {}
      let streamError = ''
      for await (const chunk of stream) {
        const kind = chunk && chunk.type ? chunk.type : 'unknown'
        kinds[kind] = (kinds[kind] || 0) + 1
        if (typeof chunk.text === 'string') {
          if (kind === 'text-delta' || kind === 'text' || kind === 'content' || kind === 'message') text += chunk.text
        }
        if (kind === 'error') streamError = String(chunk.message || chunk.error || '')
      }
      if (text.trim() === '') {
        logLine('LLM 返回空：chunk 分布=' + JSON.stringify(kinds) + ' 耗时已结束' + (streamError ? ' | 流错误=' + streamError.slice(0, 200) : ''))
      }
      return text
    } finally {
      clearTimeout(timer)
    }
  }

  function parseJsonLoose(text) {
    const raw = String(text || '').trim()
    if (raw === '') return null
    try { return JSON.parse(raw) } catch { /* 继续 */ }
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
    if (fence) { try { return JSON.parse(fence[1].trim()) } catch { /* 继续 */ } }
    const m = raw.match(/\{[\s\S]*\}/)
    if (!m) return null
    try { return JSON.parse(m[0]) } catch { /* 继续 */ }
    try {
      return JSON.parse(m[0].replace(/,\s*([}\]])/g, '$1').replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3'))
    } catch { return null }
  }

  async function classifyEpisode({ title, mainTitle, existing, insist = false, content = null }) {
    const system = '你是视频课程分类助手。判断一节课程属于哪个学科，并给出关键词。'
    const user = [
      '本节标题：' + JSON.stringify(title),
      mainTitle ? '所属课程：' + JSON.stringify(mainTitle) : '',
      '已有学科列表：' + JSON.stringify(existing),
      '',
      '只返回一个合法 JSON 对象（不要任何多余文字、不要 markdown 代码块、不要尾逗号）：',
      '{"isCourse":true,"subject":"学科名","title":"清洗后的本节标题","keywords":["关键词1","关键词2"]}',
      '',
      '规则：',
      '- isCourse=false 只用于「确实没有知识含量」的内容：纯音乐、无解说游戏实况、直播闲聊、新闻播报、广告。标题里的营销词（速成/突击/押题/期末救急/2小时掌握等）恰恰是课程标题的常态，一律判 true。',
      '- 若属于已有学科之一，subject 必须与列表里某个名字完全一致；否则给一个简洁的新学科名（中文，≤8 字，如 机器学习/前端开发/高等数学）。',
      '- title 为去掉 P 序号前缀与平台后缀后的本节标题（保留本节特征词）。',
      '- keywords 为 3~6 个核心知识点关键词。',
      insist ? '\n【重要】用户已从课程合辑中明确挑选了这一集，除非内容明显是纯广告/纯音乐/直播闲聊，否则必须 isCourse=true。' : '',
      insist && content ? '\n已抓取到的内容证据（帮助判断）：\n简介：' + String(content.desc || '（无）').slice(0, 200) + '\n弹幕 ' + (content.danmaku || []).length + ' 条、评论 ' + (content.comments || []).length + ' 条' : '',
    ].filter(Boolean).join('\n')
    let parsed = parseJsonLoose(await callLlm({ system, user, maxTokens: 700 }))
    if (!parsed) {
      parsed = parseJsonLoose(await callLlm({ system, user: user + '\n\n（上一次回复无法解析。请严格只输出一个合法 JSON 对象本身。）', maxTokens: 700 }))
    }
    return parsed
  }

  async function summarizeEpisode({ title, subject, keywords, content, mainTitle, retryNote = false }) {
    const system = '你是学习笔记整理专家，为一节视频课程生成「知识笔记」（Markdown + Mermaid 思维导图）。'
    const mermaidTitle = String(title || '').replace(/[()[\]{}|<>'"\/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
    const source = []
    if (mainTitle) source.push('【所属课程】\n' + mainTitle)
    if (content.desc) source.push('【视频简介】\n' + String(content.desc).slice(0, 800))
    if (content.tags && content.tags.length) source.push('【视频标签】\n' + content.tags.join('、'))
    if (content.danmaku && content.danmaku.length) source.push('【本节弹幕（' + content.danmaku.length + ' 条）】\n' + content.danmaku.slice(0, 120).join('\n'))
    if (content.comments && content.comments.length) source.push('【评论区热评（' + content.comments.length + ' 条）】\n' + content.comments.slice(0, 20).join('\n'))
    const user = [
      '本节标题：' + title,
      '学科：' + subject,
      '关键词：' + (keywords || []).join('、'),
      '',
      source.length > 0 ? '已抓取到以下真实内容，请优先基于它们总结（不要凭空编造）：\n\n' + source.join('\n\n') : '',
      '',
      '只返回 Markdown（不要任何解释、不要首尾多余说明），结构如下：',
      '',
      '## ' + title,
      '',
      '> 一句话简介（概括本节核心内容）',
      '',
      '### 核心知识点',
      '- **主题一**',
      '  - 要点',
      '  - 要点',
      '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；左 == 与右 == 一个都不能少、必须成对出现，只包住被强调的词句，不跨行、不包整条要点。示例：- 抓大头法：==🟡️看幂次，上大无穷下大零，相同则为系数比==）',
      '',
      '### 本章节重点公式',
      '- **公式名称**：$LaTeX 公式$',
      '（只收集本节例题中实际引用过的数理公式；每条 = 中文公式名称 + LaTeX 表达式，用行内 $...$ 或块级 $$...$$；**不要引用具体例题的编号或上下文**；若本节没有引用任何公式，只写一行「（本节未引用公式）」）',
      '',
      '### 表格与结构图',
      '（只有当视频里确有表格/对比表/分类清单等信息时才写本节，否则整节省略）',
      '| 名称 | 说明 |',
      '| --- | --- |',
      '| … | … |',
      '（竖线 | 用于分割列、第二行用 --- 定义列标题；首尾也带竖线；最多 4 列、不超过 8 行数据）',
      '（若存在复杂关系图——流程、拓扑、依赖、状态迁移等——用 mermaid flowchart 或 graph 代码块表示；节点文字避免 ()、[]、{}、竖线、引号等特殊字符）',
      '',
      '### 弹幕与评论讨论焦点',
      '- 观众关注/讨论的重点（1~3 条；没有弹幕评论时写「本节暂无观众讨论」）',
      '',
      '### 思维导图',
      '```mermaid',
      'mindmap',
      '  root((' + mermaidTitle + '))',
      '    ...',
      '```',
      '',
      '要求：全部用中文；知识点 8~20 条、分 2~3 层；mermaid 用 mindmap 语法、2~3 层、节点文字避免括号等特殊字符；表格/公式/高亮只基于视频真实内容，不得凭空编造；除上述标记外不要输出任何解释文字。',
      retryNote ? '\n\n（⚠️ 上一次回复没有被接受：必须以 "## ' + title + '" 作为全文第一行、直接输出 Markdown 本体，不要任何前言、不要用代码块包住整篇。）' : '',
    ].filter((line) => line !== null).join('\n')
    return await callLlm({ system, user, maxTokens: config.importMaxTokens })
  }

  function cleanEpisodeTitle(text) {
    return String(text || '')
      .replace(/^(P|p)\d+[\s.、:：-]*/, '')
      .replace(/\s*[-_]\s*(哔哩哔哩|bilibili).*$/i, '')
      .trim()
  }

  async function processEpisode(job, episode, status) {
    const notesCore = await loadSharedModule('notes')
    const bili = await loadSharedModule('bili')
    const startedAt = Date.now()
    const mainTitle = job.collection && job.collection.mainTitle ? job.collection.mainTitle : ''
    const noteTitle = cleanEpisodeTitle(episode.title) || episode.title

    const content = await bili.fetchEpisodeContent({ bvid: episode.bvid, cid: episode.cid, aid: episode.aid })
    if (!content.cid) throw new Error('取不到该集的 cid（视频可能已删除或需要登录）')

    let cls = await classifyEpisode({ title: noteTitle, mainTitle, existing: existingSubjects() })
    if (!cls || cls.isCourse === false) {
      // 用户是从合辑里明确挑选的：带着内容证据再确认一次，防营销词标题误伤
      cls = await classifyEpisode({ title: noteTitle, mainTitle, existing: existingSubjects(), insist: true, content })
    }
    if (!cls || cls.isCourse === false) {
      // 批量导入不硬跳：用户明确挑选了这一集，先落「未分类」，学科之后在面板里一键改
      logLine('批量导入分类兜底：两次判定为非课程 → 按「未分类」导入 title=' + JSON.stringify(noteTitle))
      cls = { isCourse: true, subject: '未分类', title: noteTitle, keywords: [] }
    }
    const subject = String(cls.subject || '未分类').trim() || '未分类'
    const title = String(cls.title || noteTitle).trim() || noteTitle
    const keywords = (Array.isArray(cls.keywords) ? cls.keywords : []).map(String).filter(Boolean)
    if (content.tags && content.tags.length) {
      for (const tag of content.tags) if (tag && keywords.indexOf(tag) === -1 && keywords.length < 10) keywords.push(tag)
    }
    const highlight = await loadSharedModule('highlight')
    const normalizeHighlights = highlight.normalizeHighlights
    let rawMarkdown = normalizeHighlights(await summarizeEpisode({ title, subject, keywords, content, mainTitle }))
    let markdown = String(rawMarkdown || '').trim()
    if (markdown.indexOf('## ') === -1) {
      // 重试一次并纠正格式要求（偶发：模型返回前言/把正文包进代码块）
      logLine('批量导入生成重试：LLM 回复前 200 字 = ' + JSON.stringify(String(rawMarkdown || '').slice(0, 200)))
      rawMarkdown = normalizeHighlights(await summarizeEpisode({ title, subject, keywords, content, mainTitle, retryNote: true }))
      markdown = String(rawMarkdown || '').trim()
    }
    if (markdown.indexOf('## ') === -1) {
      logLine('批量导入生成校验失败：LLM 重试后仍无效，前 300 字 = ' + JSON.stringify(String(rawMarkdown || '').slice(0, 300)))
      throw new Error('LLM 没有返回可用的 Markdown 笔记（首行应为 "## 标题"；已记入 delivery.log 供排查）')
    }

    const appended = notesCore.appendNote(importView(), { subject, title, body: markdown })
    if (!appended.ok) {
      if (appended.duplicate) return { index: episode.index, title, ok: true, skipped: true, subject, message: '已存在同名笔记，跳过', ms: Date.now() - startedAt }
      throw new Error(appended.error)
    }
    if (!job.options || job.options.autoDeliver !== true) {
      const key = noteKey(subject, title)
      ledger.notes[key] = {
        subject, title, hash: hashNote(subject, title, markdown), noteFile: appended.noteFile,
        status: 'baseline', attempts: 0, sessionId: '', deliveredAt: 0, lastError: '',
        importedAt: Date.now(), importJobId: job.id,
      }
      saveLedger()
    }
    logLine('批量导入完成 subject=' + subject + ' title=' + JSON.stringify(title) + ' 耗时 ' + (Date.now() - startedAt) + 'ms')
    return { index: episode.index, title, ok: true, subject, noteFile: appended.noteFile, ms: Date.now() - startedAt }
  }

  async function regenerateAfterImport() {
    try {
      const notesCore = await loadSharedModule('notes')
      const view = importView()
      const result = await notesCore.regenerateAll({
        manualsDir: view.manualsDir, outputDir: view.outputDir, statePath: view.statePath,
        notesDir: view.notesDir, subjects: [],
      })
      const failed = result.results.filter((r) => !r.ok)
      logLine('导入收尾：Word 重建 ' + (result.results.length - failed.length) + ' 份成功' + (failed.length > 0 ? '，' + failed.length + ' 份失败（' + failed[0].error + '）' : ''))
      lastDocxSignature = manualDocxSignature().sig
    } catch (error) {
      logLine('导入收尾重建 Word 失败 msg=' + errText(error))
    }
  }

  // 手册文件指纹（不含 index.md，避免重建总览后自己触发自己）
  function manualDocxSignature() {
    const view = importView()
    if (!existsSync(view.manualsDir)) return { sig: '', settling: false }
    const now = Date.now()
    const parts = []
    let settling = false
    for (const name of readdirSync(view.manualsDir).filter((n) => n.endsWith('.md') && n !== 'index.md').sort()) {
      try {
        const st = statSync(join(view.manualsDir, name))
        if (now - st.mtimeMs < config.settleMs) { settling = true; continue }
        parts.push(name + ':' + st.size + ':' + Math.floor(st.mtimeMs))
      } catch { /* 文件可能正被原子替换，下轮再看 */ }
    }
    return { sig: parts.join('|'), settling }
  }

  // 关闭投递时 coursemap 不再自己生成 Word；这里独立盯手册变化，重建 Word（纯 JS，不依赖 Python）
  let lastDocxSignature = ''
  let docxSyncing = false
  async function syncManualDocx() {
    if (docxSyncing || importRunning) return
    try {
      const { sig, settling } = manualDocxSignature()
      if (!sig || settling || sig === lastDocxSignature) return
      docxSyncing = true
      const notesCore = await loadSharedModule('notes')
      const view = importView()
      const result = await notesCore.regenerateAll({
        manualsDir: view.manualsDir, outputDir: view.outputDir, statePath: view.statePath,
        notesDir: view.notesDir, subjects: [],
      })
      lastDocxSignature = sig
      const failed = result.results.filter((r) => !r.ok)
      if (failed.length > 0) logLine('Word 同步：' + failed.length + ' 份失败（' + failed[0].error + '）')
    } catch (error) {
      logLine('Word 同步失败 msg=' + errText(error))
    } finally {
      docxSyncing = false
    }
  }

  /** 主循环：一次一集，由控制 tick（2s）驱动；与后台检测互斥（期间挂起 coursemap 防手册并发写）。 */
  async function maybeRunImport() {
    if (importRunning) return
    const job = readImportJob()
    if (!job) return
    let status = readImportStatus()
    if (!status || status.jobId !== job.id) {
      status = {
        version: 1, jobId: job.id, state: 'running', total: job.episodes.length, done: 0,
        current: null, results: [], startedAt: Date.now(), updatedAt: Date.now(), finishedAt: 0,
        lastError: '', collection: job.collection || {}, autoDeliver: Boolean(job.options && job.options.autoDeliver),
      }
      writeImportStatus(status)
      logLine('批量导入开始 jobId=' + job.id + ' 共 ' + job.episodes.length + ' 集（' + ((job.collection && job.collection.title) || '') + '）')
    }
    if (status.state !== 'running') return

    importRunning = true
    coursemapSuspend = true
    try {
      while (true) {
        const fresh = readImportJob()
        if (!fresh || fresh.id !== job.id) { finishImport(status, 'cancelled', '任务被替换或删除'); break }
        if (fresh.cancel === true) { finishImport(status, 'cancelled', ''); break }
        const doneSet = new Set(status.results.map((r) => r.index))
        const episode = job.episodes.find((ep) => !doneSet.has(ep.index))
        if (!episode) { finishImport(status, 'done', ''); break }
        status.current = { index: episode.index, title: episode.title, startedAt: Date.now() }
        status.updatedAt = Date.now()
        writeImportStatus(status)
        try {
          status.results.push(await processEpisode(job, episode, status))
        } catch (error) {
          const message = errText(error)
          status.lastError = message
          status.results.push({ index: episode.index, title: episode.title, ok: false, message, ms: 0 })
          logLine('批量导入第 ' + episode.index + ' 集失败：' + message)
        }
        status.done = status.results.length
        status.updatedAt = Date.now()
        writeImportStatus(status)
        const every = Math.max(1, config.importRegenerateEvery)
        if (status.done % every === 0 && status.done < status.total) await regenerateAfterImport()
      }
    } catch (error) {
      finishImport(status, 'error', errText(error))
    } finally {
      importRunning = false
      coursemapSuspend = false
      await regenerateAfterImport()
      writeEngineHeartbeat()
      const added = status.results.filter((r) => r.ok && !r.skipped).length
      await notifyWeb('📥 合辑导入' + (status.state === 'done' ? '完成' : '结束') + '：新增 ' + added + '/' + status.total + ' 篇笔记（' + ((status.collection && status.collection.title) || '') + '）')
    }
  }

  function finishImport(status, state, error) {
    status.state = state
    status.finishedAt = Date.now()
    status.updatedAt = Date.now()
    status.current = null
    if (error) status.lastError = error
    writeImportStatus(status)
    logLine('批量导入结束 state=' + state + ' 完成 ' + status.done + '/' + status.total + (error ? ' 错误：' + error : ''))
  }

  function normTitle(text) { return String(text || '').replace(/\s+/g, ' ').trim().toLowerCase() }



  function readManual(file, subject) {
    const full = join(config.manualsDir, file)
    try {
      const st = statSync(full)
      if (Date.now() - st.mtimeMs < config.settleMs) return null // 可能正在被写，下一轮再读
      let text = readFileSync(full, 'utf8')
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
      return splitNotes(text, subject)
    } catch (error) {
      logLine('读取手册失败 file=' + file + ' msg=' + errText(error))
      return null
    }
  }

  function collectNotes() {
    let files = []
    try {
      files = readdirSync(config.manualsDir).filter((f) => String(f).toLowerCase().endsWith('.md'))
    } catch { return [] }
    const out = []
    for (const file of files) {
      const subject = String(file).slice(0, -3)
      if (subject === 'index') continue // 课程总览，不是笔记
      const notes = readManual(String(file), subject)
      if (notes === null) continue
      for (const note of notes) out.push({ subject, title: note.title, body: note.body, hash: note.hash })
    }
    return out
  }

  function buildNoteFile(note) {
    return [
      '---',
      '学科: ' + note.subject,
      '视频: ' + note.title,
      '生成时间: ' + nowText(),
      '来源: dsh-video-coursemap（B站简介/字幕/弹幕/评论提炼）',
      '---',
      '',
      note.body,
      '',
    ].join('\n')
  }

  function writeNoteFile(note) {
    const dir = join(config.notesDir, safeSegment(note.subject, '未分类'))
    ensureDir(dir)
    const content = buildNoteFile(note)
    const base = nowStamp() + '-' + safeSegment(note.title, '未命名视频')
    for (let i = 0; i < 1000; i++) {
      const suffix = i === 0 ? '' : '-' + note.hash.slice(0, 8) + (i > 1 ? '-' + i : '')
      const file = join(dir, base + suffix + '.md')
      try {
        writeFileSync(file, content, { flag: 'wx' })
        return file
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        if (readFileSync(file, 'utf8') === content) return file
      }
    }
    throw new Error('同名笔记过多，已停止写入')
  }

  function buildPrompt(note) {
    return [
      '【课程知识笔记自动交付】',
      '学科：' + note.subject + '｜视频：' + note.title + '｜来源：dsh-video-coursemap 实时检测（B站简介/字幕/弹幕/评论提炼）',
      '',
      '请原样保留下面的笔记内容，不要重写；然后只用 3~5 行回复：本课最值得记住的 3 个要点 + 1 个建议追问的问题。不要调用任何工具。',
      '',
      '---',
      '',
      note.body,
    ].join('\n')
  }

  function currentModelSelection() {
    try {
      const sel = ctx.get('agentDefaultModel')?.currentSelection?.()
      if (sel && typeof sel.provider === 'string' && typeof sel.model === 'string') {
        return { provider: sel.provider, model: sel.model }
      }
    } catch { /* 忽略 */ }
    return null
  }

  async function deliverOne(note) {
    let deSession = null
    try { deSession = ctx.tools.get('de_session') } catch { deSession = null }
    if (!deSession || typeof deSession.execute !== 'function') {
      return { ok: false, message: 'de_session 不可用：dsh-memory-evolve 的「会话编排」（sessionEnabled）未开启' }
    }
    const selection = currentModelSelection()
    const args = { action: 'spawn', prompt: buildPrompt(note), cwd: config.deliverCwd }
    if (selection !== null) {
      args.provider = selection.provider
      args.model = selection.model
    }
    let spawned = null
    try {
      spawned = await deSession.execute(args, undefined)
    } catch (error) {
      return { ok: false, message: 'de_session spawn 抛错：' + errText(error) }
    }
    if (!spawned || spawned.ok !== true || typeof spawned.sessionId !== 'string' || spawned.sessionId === '') {
      return { ok: false, message: 'de_session spawn 失败：' + String((spawned && spawned.message) || '未知原因') }
    }
    const sessionId = spawned.sessionId
    const title = config.sessionTitlePrefix + truncate(note.title, 40)
    const alias = config.aliasFromSubject ? truncate(note.subject, 10) : undefined
    try {
      const renameArgs = { action: 'rename', sessionId, title }
      if (alias !== undefined) renameArgs.alias = alias
      await deSession.execute(renameArgs, undefined)
    } catch (error) {
      logLine('rename 失败（不影响交付）sessionId=' + sessionId + ' msg=' + errText(error))
    }
    return { ok: true, sessionId, message: String(spawned.message || '') }
  }

  async function notifyWeb(text) {
    if (!config.notifyWeb) return
    let send = null
    try { send = ctx.tools.get('de_channel_send') } catch { send = null }
    if (!send || typeof send.execute !== 'function') return
    try {
      await send.execute({ channels: 'web', content: text }, undefined)
    } catch (error) {
      logLine('站内通知失败（忽略）msg=' + errText(error))
    }
  }

  function isEligible(note, mode) {
    const entry = ledger.notes[noteKey(note.subject, note.title)]
    if (mode === 'all') return !entry || entry.status !== 'delivered'
    if (entry === undefined) return true
    if (entry.status === 'failed') return true // 未达重试上限，重来
    return false // delivered / baseline / gaveup
  }

  function primeBaseline(notes) {
    if (ledger.primed) return 0
    let marked = 0
    for (const note of notes) {
      const key = noteKey(note.subject, note.title)
      let noteFile = ''
      try { noteFile = writeNoteFile(note) } catch (error) { logLine('落笔记文件失败 key=' + key + ' msg=' + errText(error)) }
      if (config.deliverExisting) continue // 回灌模式：不打 baseline，交给交付循环
      ledger.notes[key] = {
        subject: note.subject,
        title: note.title,
        hash: note.hash,
        noteFile,
        status: 'baseline',
        attempts: 0,
        sessionId: '',
        deliveredAt: 0,
        lastError: '',
      }
      marked += 1
    }
    ledger.primed = true
    saveLedger()
    if (marked > 0) logLine('首次启动基线化：' + marked + ' 份历史笔记记为 baseline（不建会话）')
    return marked
  }

  /**
   * 跑一轮扫描 + 交付。
   * @param {object} options { mode: 'pending'|'all', limit:number|null, title:string|null, subject:string|null }
   *   mode 'pending'（定时器/默认）：只交付台账里没有的或 failed 的；
   *   mode 'all'：连 baseline 也一起补交付（历史回灌）。
   */
  async function runOnce(options = {}) {
    const mode = options.mode === 'all' ? 'all' : 'pending'
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : config.maxDeliverPerPoll
    const onlyTitle = typeof options.title === 'string' && options.title.trim() !== '' ? options.title.trim() : null
    const onlySubject = typeof options.subject === 'string' && options.subject.trim() !== '' ? options.subject.trim() : null
    if (running) return { ok: false, busy: true, delivered: 0, message: '上一轮交付尚未结束，稍后再试' }
    if (mode === 'pending' && control.deliverEnabled === false) {
      return { ok: true, delivered: 0, pendingLeft: 0, results: [], message: '自动投递已关闭（面板 deliverEnabled=false）；手动交付仍可用' }
    }
    running = true
    try {
      const notes = collectNotes()
      primeBaseline(notes)
      const targets = notes.filter((note) => {
        if (onlyTitle !== null && note.title.indexOf(onlyTitle) === -1) return false
        if (onlySubject !== null && note.subject !== onlySubject) return false
        return isEligible(note, mode)
      })
      const batch = targets.slice(0, limit)
      const results = []
      for (const note of batch) {
        const key = noteKey(note.subject, note.title)
        const previous = ledger.notes[key] || { attempts: 0, deliveredAt: 0 }
        let noteFile = previous.noteFile || ''
        try { noteFile = writeNoteFile(note) } catch (error) { logLine('落笔记文件失败 key=' + key + ' msg=' + errText(error)) }
        const outcome = await deliverOne(note)
        const attempts = (previous.attempts || 0) + 1
        if (outcome.ok) {
          ledger.notes[key] = {
            subject: note.subject,
            title: note.title,
            hash: note.hash,
            noteFile,
            status: 'delivered',
            attempts,
            sessionId: outcome.sessionId,
            deliveredAt: Date.now(),
            lastError: '',
          }
          logLine('已交付 subject=' + note.subject + ' title=' + JSON.stringify(note.title) + ' sessionId=' + outcome.sessionId + ' noteFile=' + noteFile)
          results.push({ ok: true, subject: note.subject, title: note.title, sessionId: outcome.sessionId, noteFile })
        } else {
          const gaveUp = attempts >= config.retryLimit
          ledger.notes[key] = {
            subject: note.subject,
            title: note.title,
            hash: note.hash,
            noteFile,
            status: gaveUp ? 'gaveup' : 'failed',
            attempts,
            sessionId: previous.sessionId || '',
            deliveredAt: previous.deliveredAt || 0,
            lastError: outcome.message,
          }
          lastError = outcome.message
          logLine('交付失败（第 ' + attempts + '/' + config.retryLimit + ' 次，' + (gaveUp ? '不再重试' : '下轮重试') + '）subject=' + note.subject + ' title=' + JSON.stringify(note.title) + ' msg=' + outcome.message)
          results.push({ ok: false, subject: note.subject, title: note.title, message: outcome.message })
        }
        saveLedger()
      }
      lastRunAt = Date.now()
      lastDelivered = results.filter((r) => r.ok)
      const deliveredCount = results.filter((r) => r.ok).length
      if (deliveredCount > 0) {
        const summary = lastDelivered.map((r) => r.subject + ' · ' + truncate(r.title, 40)).join('；')
        await notifyWeb('📚 新课程笔记已交付到新会话：' + summary)
      }
      const pendingLeft = Math.max(0, targets.length - batch.length)
      const message = batch.length === 0
        ? '没有待交付的新笔记（台账已是最新）'
        : '本轮处理 ' + batch.length + ' 份笔记，成功 ' + deliveredCount + ' 份' + (pendingLeft > 0 ? '，剩余 ' + pendingLeft + ' 份留待下一轮' : '')
      if (deliveredCount > 0) await regenerateAfterImport()
      return { ok: true, delivered: deliveredCount, pendingLeft, results, message }
    } catch (error) {
      lastError = errText(error)
      logLine('runOnce 异常 msg=' + lastError)
      return { ok: false, delivered: 0, message: '交付流程异常：' + lastError }
    } finally {
      running = false
    }
  }

  function ledgerSummary() {
    const entries = Object.values(ledger.notes)
    const counts = { delivered: 0, baseline: 0, failed: 0, gaveup: 0 }
    for (const entry of entries) {
      if (entry && typeof entry.status === 'string' && counts[entry.status] !== undefined) counts[entry.status] += 1
    }
    return { total: entries.length, counts }
  }

  // ---- 工具：状态 ----
  ctx.effect(() => ctx.tools.register({
    name: 'course_notes_status',
    description: '查看「课程笔记自动交付桥」状态：笔记源目录、笔记中心目录、台账统计（已交付/基线/失败/放弃）、最近一次交付与错误。',
    parameters: { type: 'object', properties: {}, required: [] },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          deliverEnabled: { type: 'boolean' },
          manualsDir: { type: 'string' },
          notesDir: { type: 'string' },
          deliverCwd: { type: 'string' },
          ledgerTotal: { type: 'integer' },
          delivered: { type: 'integer' },
          baseline: { type: 'integer' },
          failed: { type: 'integer' },
          gaveup: { type: 'integer' },
          lastRunAt: { type: 'integer' },
          lastError: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (_args, value) => [{ type: 'text', text: value.message ?? '' }],
    },
    async execute() {
      const summary = ledgerSummary()
      const lines = [
        '课程笔记自动交付桥状态：',
        '- 自动交付：' + config.deliverEnabled + '（每 ' + config.pollMs + 'ms 扫描，每轮最多 ' + config.maxDeliverPerPoll + ' 个会话）',
        '- 笔记源：' + config.manualsDir,
        '- 笔记中心：' + config.notesDir,
        '- 新会话工作目录：' + config.deliverCwd,
        '- 台账：共 ' + summary.total + ' 条（已交付 ' + summary.counts.delivered + ' / 基线 ' + summary.counts.baseline + ' / 失败 ' + summary.counts.failed + ' / 放弃 ' + summary.counts.gaveup + '）',
        '- 最近一轮：' + (lastRunAt === 0 ? '（尚未运行）' : new Date(lastRunAt).toLocaleString('zh-CN', { hour12: false })),
        '- 最近错误：' + (lastError === '' ? '（无）' : lastError),
      ]
      return {
        ok: true,
        deliverEnabled: config.deliverEnabled,
        manualsDir: config.manualsDir,
        notesDir: config.notesDir,
        deliverCwd: config.deliverCwd,
        ledgerTotal: summary.total,
        delivered: summary.counts.delivered,
        baseline: summary.counts.baseline,
        failed: summary.counts.failed,
        gaveup: summary.counts.gaveup,
        lastRunAt,
        lastError,
        message: lines.join('\n'),
      }
    },
  }), 'dsh-course-notes: status tool')

  // ---- 工具：手动交付 ----
  ctx.effect(() => ctx.tools.register({
    name: 'course_notes_deliver',
    description: '手动触发一次笔记交付：扫描手册里的笔记，新建 DSH 会话并把笔记投递到对话框。mode=pending（默认）只交付未交付的；mode=all 连历史基线笔记一起补交付（回灌）。可用 title/subject 只交付指定视频/学科。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['pending', 'all'], description: 'pending=只交付新的/失败重试（默认）；all=连历史笔记一起补交付' },
        title: { type: 'string', description: '可选：只交付标题包含该关键词的笔记' },
        subject: { type: 'string', description: '可选：只交付该学科的笔记' },
        limit: { type: 'integer', description: '本轮最多交付几份（默认取配置 maxDeliverPerPoll）' },
      },
      required: [],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          delivered: { type: 'integer' },
          message: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (_args, value) => [{ type: 'text', text: value.message ?? '' }],
    },
    async execute(args) {
      const result = await runOnce({
        mode: args?.mode === 'all' ? 'all' : 'pending',
        title: typeof args?.title === 'string' ? args.title : null,
        subject: typeof args?.subject === 'string' ? args.subject : null,
        limit: Number.isInteger(args?.limit) ? args.limit : null,
      })
      const detail = (result.results || []).map((item) => (item.ok ? '✅ ' : '❌ ') + item.subject + ' · ' + item.title + (item.ok ? ' → ' + item.sessionId : '：' + item.message))
      const text = [result.message].concat(detail).join('\n')
      return { ok: result.ok === true, delivered: result.delivered || 0, message: text }
    },
  }), 'dsh-course-notes: deliver tool')

  // 启动初始化：读控制文件 + 首次基线化（历史笔记落文件、不建会话）
  try {
    readControl()
    if (!ledger.primed) primeBaseline(collectNotes())
  } catch (error) {
    logLine('启动初始化失败 msg=' + errText(error))
  }

  // 启动即同步一次 coursemap 配置（保证「关着开关重启 DSH」保持关闭，不回弹）
  void (async () => {
    await syncCoursemap()
    guardCordisYml()
    writeEngineHeartbeat()
  })()

  async function loopTick() {
    try {
      await runOnce({ mode: 'pending' })
      await handleRequests()
      await syncManualDocx()
    } catch (error) {
      lastError = errText(error)
      logLine('循环异常 msg=' + lastError)
    }
    writeEngineHeartbeat()
    loopTimer = setTimeout(() => { void loopTick() }, Math.max(2000, control.bridgePollMs))
  }

  ctx.effect(() => {
    // 控制同步（2s）：读控制文件 → 热更新 coursemap 配置（值没变就不碰）
    const controlTicker = setInterval(() => {
      readControl()
      void syncCoursemap()
      void maybeRunImport()
    }, 2000)
    // 心跳（5s）：给面板报「引擎侧实际生效值」+ cordis.yml 护栏自检
    const heartbeater = setInterval(() => {
      guardCordisYml()
      writeEngineHeartbeat()
    }, 5000)
    // 交付循环（间隔由控制文件 bridgePollMs 决定，自适应）
    loopTimer = setTimeout(() => { void loopTick() }, Math.max(2000, control.bridgePollMs))
    return () => {
      clearInterval(controlTicker)
      clearInterval(heartbeater)
      if (loopTimer) clearTimeout(loopTimer)
      loopTimer = null
    }
  }, 'dsh-course-notes: control + poll timer')

  console.log('[dsh-course-notes] 已启动：控制文件 ' + CONTROL_PATH + '；扫描 ' + config.manualsDir + '；笔记落到 ' + config.notesDir)
}
