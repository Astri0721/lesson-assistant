/**
 * notes-core.mjs — 课程助手笔记核心（面板 / 脚本共用）
 *
 * 与 dsh-video-coursemap 的手册格式严格对齐：
 *   文件头   = "# <学科> 学习手册" + "<!-- OVERVIEW_START -->…<!-- OVERVIEW_END -->"
 *   每节课   = "## <视频标题>" 开头，段与段之间用 "\n\n---\n\n" 分隔
 *
 * 提供：纯函数（解析/重建/概览/哈希）+ 文件操作（原子写、台账、学科重组、docx 重生成）。
 * 零第三方依赖。⚠️ 修改分段规则时，必须同步 plugin/dsh-course-notes/lib/index.js 的 splitNotes()。
 */

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { convertMarkdownToDocx } from './md2docx.mjs'

export const SEP = '\n\n---\n\n'
export const OVERVIEW_START = '<!-- OVERVIEW_START -->'
export const OVERVIEW_END = '<!-- OVERVIEW_END -->'
const FENCE = '```'

/* ───────────────────────── 基础工具 ───────────────────────── */

export function ensureDir(p) { if (!existsSync(p)) mkdirSync(p, { recursive: true }) }

export function atomicWrite(file, content) {
  ensureDir(dirname(file))
  const tmp = file + '.tmp.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8)
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, file)
}

export function errText(error) { return error && error.message ? error.message : String(error) }

export function pad2(n) { return String(n).padStart(2, '0') }

export function stamp(date = new Date()) {
  return '' + date.getFullYear() + pad2(date.getMonth() + 1) + pad2(date.getDate()) + '-' + pad2(date.getHours()) + pad2(date.getMinutes())
}

export function nowText(date = new Date()) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' +
    pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
}

export function truncate(text, max) {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max) : s
}

export function safeSegment(text, fallback = '未命名') {
  const s = String(text || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
  return truncate(s, 60) || fallback
}

export function normTitle(title) {
  return String(title || '').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** 台账主键：学科 + 归一化标题（与插件保持一致，不能用内容哈希）。 */
export function noteKey(subject, title) {
  return String(subject || '') + '#' + normTitle(title)
}

export function hashNote(subject, title, body) {
  return createHash('sha256').update(String(subject) + '\n' + String(title) + '\n' + String(body)).digest('hex').slice(0, 16)
}

function mermaidSafe(text) {
  return String(text || '').replace(/[()[\]{}|<>'"\\/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
}

/* ───────────────────────── 手册解析 / 重建 ───────────────────────── */

/** 切分：返回 { header, blocks:[{title, body}] }，body 含 "## 标题" 整段。 */
export function splitManual(text) {
  const parts = String(text || '').split(SEP)
  const header = []
  const blocks = []
  for (const piece of parts) {
    const t = piece.replace(/^\s+/, '').replace(/\s+$/, '')
    if (t === '') continue
    if (t.slice(0, 3) === '## ') {
      blocks.push({ title: truncate(t.slice(3).split('\n')[0].trim(), 200), body: t })
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1].body = blocks[blocks.length - 1].body + SEP + t
    } else {
      header.push(t)
    }
  }
  return { header: header.join(SEP), blocks }
}

export function buildOverview(subject, titles) {
  const lines = [FENCE + 'mermaid', 'mindmap', '  root((' + mermaidSafe(subject) + '))']
  for (const t of titles) lines.push('    ' + mermaidSafe(t))
  lines.push(FENCE)
  return OVERVIEW_START + '\n## 学科总览\n' + lines.join('\n') + '\n' + OVERVIEW_END
}

/** 用「文件头 + 学科总览 + 全部分块」重建整份手册。 */
export function buildManual(subject, blocks, header) {
  const titles = blocks.map((b) => b.title)
  const overview = buildOverview(subject, titles)
  let head = header && header.trim() !== '' ? header.trim() : '# ' + subject + ' 学习手册'
  const start = head.indexOf(OVERVIEW_START)
  const end = head.indexOf(OVERVIEW_END)
  if (start !== -1 && end !== -1) {
    head = head.slice(0, start) + overview + head.slice(end + OVERVIEW_END.length)
  } else {
    head = head + '\n\n' + overview
  }
  if (blocks.length === 0) return head.replace(/\s+$/, '') + '\n'
  return head.replace(/\s+$/, '') + SEP + blocks.map((b) => b.body.replace(/\s+$/, '')).join(SEP) + '\n'
}

/* ───────────────────────── 目录级操作 ───────────────────────── */

export function manualsPath(manualsDir, subject) { return join(manualsDir, subject + '.md') }

export function readManual(manualsDir, subject) {
  const file = manualsPath(manualsDir, subject)
  if (!existsSync(file)) return { subject, header: '# ' + subject + ' 学习手册', blocks: [], file, exists: false }
  const text = readFileSync(file, 'utf8')
  const { header, blocks } = splitManual(text)
  return { subject, header, blocks, file, exists: true }
}

export function writeManual(manualsDir, subject, manual) {
  ensureDir(manualsDir)
  atomicWrite(manualsPath(manualsDir, subject), buildManual(subject, manual.blocks, manual.header))
}

/** 列出全部笔记（跳过 index.md）。 */
export function listNotes(manualsDir) {
  if (!existsSync(manualsDir)) return []
  const out = []
  for (const file of readdirSync(manualsDir)) {
    if (!String(file).toLowerCase().endsWith('.md')) continue
    const subject = String(file).slice(0, -3)
    if (subject === 'index') continue
    const manual = readManual(manualsDir, subject)
    const fileStat = statSync(join(manualsDir, file))
    for (const block of manual.blocks) {
      if (block.title === '' || block.title.indexOf('学科总览') !== -1) continue
      out.push({
        id: noteKey(subject, block.title),
        subject,
        title: block.title,
        hash: hashNote(subject, block.title, block.body),
        body: block.body,
        chars: block.body.length,
        manualFile: join(manualsDir, file),
        manualUpdatedAt: Math.round(fileStat.mtimeMs),
      })
    }
  }
  return out
}

export function findNote(manualsDir, subject, title) {
  const manual = readManual(manualsDir, subject)
  const block = manual.blocks.find((b) => normTitle(b.title) === normTitle(title))
  return { manual, block }
}

/* ───────────────────────── 状态 / 台账 ───────────────────────── */

export function readJsonSafe(file, fallback) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch { /* 忽略 */ }
  return fallback
}

export function readCourseState(statePath) {
  const state = readJsonSafe(statePath, {})
  if (!state.subjects || typeof state.subjects !== 'object') state.subjects = {}
  if (!state.seen || typeof state.seen !== 'object') state.seen = {}
  return state
}

export function writeCourseState(statePath, state) { atomicWrite(statePath, JSON.stringify(state, null, 2) + '\n') }

export function readLedger(ledgerPath) {
  const ledger = readJsonSafe(ledgerPath, null)
  if (ledger && ledger.notes && typeof ledger.notes === 'object') {
    return { version: 1, primed: ledger.primed === true, updatedAt: ledger.updatedAt || 0, notes: ledger.notes }
  }
  return { version: 1, primed: false, updatedAt: 0, notes: {} }
}

export function writeLedger(ledgerPath, ledger) {
  ledger.updatedAt = Date.now()
  atomicWrite(ledgerPath, JSON.stringify(ledger, null, 2) + '\n')
}

/**
 * 把台账里的旧键搬到新键（手工改学科/改标题后必须调，否则桥接会当成新笔记再投一次）。
 */
export function moveLedgerKey(ledgerPath, oldKey, newKey, patch = {}) {
  const ledger = readLedger(ledgerPath)
  const previous = oldKey && ledger.notes[oldKey] ? ledger.notes[oldKey] : null
  if (oldKey && oldKey !== newKey && ledger.notes[oldKey]) delete ledger.notes[oldKey]
  if (newKey) {
    ledger.notes[newKey] = {
      ...(previous || { attempts: 0, sessionId: '', deliveredAt: 0, lastError: '' }),
      ...patch,
      status: patch.status || (previous && previous.status) || 'delivered',
      manualEditedAt: Date.now(),
    }
  }
  writeLedger(ledgerPath, ledger)
  return ledger
}

export function removeLedgerKey(ledgerPath, key) {
  const ledger = readLedger(ledgerPath)
  if (ledger.notes[key]) {
    delete ledger.notes[key]
    writeLedger(ledgerPath, ledger)
    return true
  }
  return false
}

/* ───────────────────────── 笔记中心（单篇文件） ───────────────────────── */

export function noteFileBody(note) {
  const lines = [
    '---',
    '学科: ' + note.subject,
    '视频: ' + note.title,
    '生成时间: ' + (note.createdAt || nowText()),
    '来源: dsh-video-coursemap（B站简介/字幕/弹幕/评论提炼）',
  ]
  if (note.editedAt) lines.push('手工修订: ' + note.editedAt)
  lines.push('---', '', note.body, '')
  return lines.join('\n')
}

const HEADER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/

export function parseNoteFile(text) {
  const m = HEADER_RE.exec(String(text || ''))
  if (!m) return { meta: {}, body: String(text || '').trim() }
  const meta = {}
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx === -1) continue
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return { meta, body: String(text).slice(m[0].length).trim() }
}

// 笔记中心可能是 Obsidian 仓库。只新增文件，绝不按标题清理、改名或覆盖。
function noteDirectory(notesDir, subject) {
  const segment = safeSegment(subject, '未分类')
  if (/^\.+$/.test(segment)) throw new Error('学科目录无效')
  return join(notesDir, segment)
}

function matchingNoteFiles(notesDir, subject, title) {
  const dir = noteDirectory(notesDir, subject)
  if (!existsSync(dir)) return []
  const want = safeSegment(title, '未命名视频')
  const matches = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md') || !entry.name.includes(want)) continue
    const path = join(dir, entry.name)
    const content = readFileSync(path, 'utf8')
    const { meta, body } = parseNoteFile(content)
    if (meta['学科'] === subject && normTitle(meta['视频']) === normTitle(title)) {
      matches.push({ path, content, body })
    }
  }
  return matches
}

export function findNoteFile(notesDir, subject, title) {
  const matches = matchingNoteFiles(notesDir, subject, title)
  return matches.length === 1 ? matches[0].path : null
}

function createNoteFile(notesDir, subject, title, content) {
  const dir = noteDirectory(notesDir, subject)
  ensureDir(dir)
  const base = stamp() + '-' + safeSegment(title, '未命名视频')
  for (let i = 0; i < 1000; i++) {
    const file = join(dir, base + (i ? '-' + i : '') + '.md')
    try {
      writeFileSync(file, content, { flag: 'wx' })
      return file
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw new Error('同名笔记过多，已停止写入')
}

export function writeNoteFile(notesDir, note) {
  const matches = matchingNoteFiles(notesDir, note.subject, note.title)
  return matches.find(m => m.body === note.body)?.path
    ?? createNoteFile(notesDir, note.subject, note.title, noteFileBody(note))
}

/* ───────────────────────── index.md / docx 重生成 ───────────────────────── */

export function buildIndexMarkdown(state) {
  const subjects = Object.keys(state.subjects || {})
  const lines = ['# 视频课程知识地图', '', '> 自动生成 · 最后更新 ' + nowText(), '', '## 学科总览', FENCE + 'mermaid', 'mindmap', '  root((课程知识地图))']
  for (const s of subjects) lines.push('    ' + mermaidSafe(s))
  lines.push(FENCE, '', '## 学科列表')
  if (subjects.length === 0) lines.push('（暂无，开始观看视频课程后会自动生成）')
  for (const s of subjects) {
    const n = (state.subjects[s] && state.subjects[s].videos ? state.subjects[s].videos.length : 0)
    lines.push('- ' + s + ' — ' + n + ' 个视频 → 「' + s + '/学习手册.docx」')
  }
  lines.push('')
  return lines.join('\n')
}

/** 把一个学科的 Markdown 转成 Word。返回 { ok, file, error }。 */
export async function regenerateDocx({ manualsDir, outputDir, subject }) {
  const manualFile = manualsPath(manualsDir, subject)
  if (!existsSync(manualFile)) return { ok: false, error: '手册不存在：' + manualFile }
  const docxDir = join(outputDir, subject)
  ensureDir(docxDir)
  const docxFile = join(docxDir, '学习手册.docx')
  try {
    await convertMarkdownToDocx(readFileSync(manualFile, 'utf8'), docxFile)
    return { ok: true, file: docxFile }
  } catch (error) {
    return { ok: false, file: docxFile, error: errText(error).trim().slice(0, 400) }
  }
}

/** 重生成课程总览（index.md + 课程总览.docx）。 */
export async function regenerateIndex({ manualsDir, outputDir, state }) {
  ensureDir(manualsDir)
  const mdFile = join(manualsDir, 'index.md')
  atomicWrite(mdFile, buildIndexMarkdown(state))
  const docxFile = join(outputDir, '课程总览.docx')
  try {
    await convertMarkdownToDocx(readFileSync(mdFile, 'utf8'), docxFile)
    return { ok: true, file: docxFile }
  } catch (error) {
    return { ok: false, file: docxFile, error: errText(error).trim().slice(0, 400) }
  }
}

/* ───────────────────────── 高层操作（面板直接用） ───────────────────────── */

/** 编辑一篇笔记的正文。 */
export async function saveNoteBody(view, { subject, title, body }) {
  const manual = readManual(view.manualsDir, subject)
  const idx = manual.blocks.findIndex((b) => normTitle(b.title) === normTitle(title))
  if (idx === -1) return { ok: false, error: '手册里找不到这篇笔记：' + subject + ' / ' + title }
  const cleaned = String(body || '').replace(/\s+$/, '')
  if (cleaned.indexOf('## ') !== 0) return { ok: false, error: '笔记正文必须以 "## 标题" 开头' }
  const noteFile = writeNoteFile(view.notesDir, { subject, title, body: cleaned, editedAt: nowText() })
  manual.blocks[idx] = { title, body: cleaned }
  writeManual(view.manualsDir, subject, manual)
  moveLedgerKey(view.ledgerPath, noteKey(subject, title), noteKey(subject, title), { hash: hashNote(subject, title, cleaned), noteFile, status: 'delivered' })
  const docx = await regenerateDocx({ manualsDir: view.manualsDir, outputDir: view.outputDir, subject })
  return { ok: true, subject, title, files: [manualsPath(view.manualsDir, subject), noteFile], docx }
}

/** 改学科：摘块 → 追加/新建目标手册 → 同步 state.json、台账、笔记中心、两份 docx、课程总览。 */
export async function recategorizeNote(view, { subject, title, toSubject, create }) {
  const target = String(toSubject || '').trim()
  if (target === '') return { ok: false, error: '目标学科不能为空' }
  if (normTitle(target) === normTitle(subject)) return { ok: false, error: '目标学科与当前学科相同' }
  // 学科名会被用作文件名与目录名：必须与 safeSegment 往返一致，否则写入会静默变成另一个名字
  if (safeSegment(target, '') !== target) return { ok: false, error: '学科名含有不能用于文件名的字符（\/:*?"<>| 或空白差异）：' + target }
  const source = readManual(view.manualsDir, subject)
  const idx = source.blocks.findIndex((b) => normTitle(b.title) === normTitle(title))
  if (idx === -1) return { ok: false, error: '手册里找不到这篇笔记：' + subject + ' / ' + title }
  const block = source.blocks[idx]
  const state = readCourseState(view.statePath)
  const targetExists = Boolean(state.subjects[target])
  if (!targetExists && !create) {
    return { ok: false, needCreate: true, error: '学科「' + target + '」不存在；如需新建请勾选「新建学科」' }
  }
  const destination = readManual(view.manualsDir, target)
  if (destination.blocks.some((b) => normTitle(b.title) === normTitle(title))) {
    return { ok: false, error: '学科「' + target + '」里已有同名笔记，请先改名或删除' }
  }

  const movedFile = writeNoteFile(view.notesDir, { subject: target, title, body: block.body })
  source.blocks.splice(idx, 1)
  destination.blocks.push(block)
  // ⚠️ 顺序很重要：先落目标手册，再落源手册。反过来的话，目标写失败会丢笔记（2026-11-22 实测踩坑）。
  writeManual(view.manualsDir, target, destination)
  writeManual(view.manualsDir, subject, source)

  if (state.subjects[subject] && Array.isArray(state.subjects[subject].videos)) {
    state.subjects[subject].videos = state.subjects[subject].videos.filter((v) => normTitle(v) !== normTitle(title))
    if (state.subjects[subject].videos.length === 0) delete state.subjects[subject]
  }
  if (!state.subjects[target]) state.subjects[target] = { createdAt: Date.now(), videos: [] }
  if (!state.subjects[target].videos.some((v) => normTitle(v) === normTitle(title))) state.subjects[target].videos.push(title)
  writeCourseState(view.statePath, state)

  const ledger = readLedger(view.ledgerPath)
  const previous = ledger.notes[noteKey(subject, title)] || {}
  delete ledger.notes[noteKey(subject, title)]
  ledger.notes[noteKey(target, title)] = {
    ...previous,
    subject: target,
    title,
    hash: hashNote(target, title, block.body),
    noteFile: movedFile,
    status: previous.status === 'delivered' || previous.status === 'baseline' ? previous.status : 'delivered',
    manualEditedAt: Date.now(),
    attempts: previous.attempts || 0,
    sessionId: previous.sessionId || '',
    deliveredAt: previous.deliveredAt || 0,
    lastError: '',
  }
  writeLedger(view.ledgerPath, ledger)

  const docx = []
  for (const sub of [subject, target]) {
    if (existsSync(manualsPath(view.manualsDir, sub))) {
      docx.push({ subject: sub, ...(await regenerateDocx({ manualsDir: view.manualsDir, outputDir: view.outputDir, subject: sub })) })
    }
  }
  const index = await regenerateIndex({ manualsDir: view.manualsDir, outputDir: view.outputDir, state })
  return { ok: true, from: subject, to: target, created: !targetExists, files: [manualsPath(view.manualsDir, subject), manualsPath(view.manualsDir, target)], noteFile: movedFile, docx, index }
}

/** 仅处理当前知识地图下的恢复记录，拒绝重定向目录。 */
function trashDir(view) { return join(dirname(view.statePath), 'note-trash') }

function checkTrashDir(dir) {
  for (const path of [dirname(dirname(dir)), dirname(dir), dir]) {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) return false
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('回收站目录异常，已停止操作')
  }
  return true
}

function validTrashRecord(item) {
  return typeof item?.subject === 'string' && item.subject.trim() !== ''
    && !/[\\/:]/.test(item.subject) && !/^\.+$/.test(item.subject)
    && typeof item.block?.title === 'string' && item.block.title.trim() !== ''
    && typeof item.block.body === 'string'
}

function trashRecord(file, id) {
  if (!lstatSync(file).isFile()) return null
  const data = readFileSync(file)
  let item
  try { item = JSON.parse(data.toString('utf8')) } catch { return null }
  if (!validTrashRecord(item)) return null
  const revision = createHash('sha256').update(file).update('\0').update(data).digest('hex')
  return { id, title: item.block.title, subject: item.subject, revision }
}

export function scanTrash(view) {
  const dir = trashDir(view)
  const items = []
  let skipped = 0
  if (!checkTrashDir(dir)) return { items, skipped }
  for (const name of readdirSync(dir).sort().reverse()) {
    if (!/^\d+\.json$/.test(name)) continue
    try {
      const item = trashRecord(join(dir, name), name.slice(0, -5))
      if (item) items.push(item)
      else skipped++
    } catch { skipped++ }
  }
  return { items, skipped }
}

export function listTrash(view) {
  return scanTrash(view).items
}

export function clearTrash(view, confirmed) {
  const dir = trashDir(view)
  const failed = []
  let removed = 0
  if (!checkTrashDir(dir)) return { removed, failed: confirmed.map(item => item.id) }
  for (const { id, revision } of confirmed) {
    if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Error('回收站编号无效')
    const file = join(dir, id + '.json')
    try {
      const current = trashRecord(file, id)
      if (!current || current.revision !== revision) {
        failed.push(id)
        continue
      }
      unlinkSync(file)
      removed++
    } catch {
      failed.push(id)
    }
  }
  return { removed, failed }
}

export async function restoreNote(view, id) {
  if (!/^\d+$/.test(id)) throw new Error('回收站编号无效')
  const path = join(trashDir(view), id + '.json')
  if (!checkTrashDir(trashDir(view)) || !lstatSync(path, { throwIfNoEntry: false })?.isFile())
    throw new Error('恢复记录不存在或已损坏')
  const item = readJsonSafe(path, null)
  if (!validTrashRecord(item))
    throw new Error('恢复记录不存在或已损坏')
  const { subject, block, video, entry, content } = item
  const { title } = block
  const { manual, block: conflict } = findNote(view.manualsDir, subject, title)
  const ledger = readLedger(view.ledgerPath)
  const key = noteKey(subject, title)
  const state = readCourseState(view.statePath)
  if (conflict || ledger.notes[key])
    throw new Error('已有同名笔记，请先处理冲突')
  manual.blocks.splice(item.index, 0, block)
  const course = state.subjects[subject] ??= { ...item.course, videos: [] }
  course.videos ??= []
  if (!course.videos.some(v => normTitle(v?.title ?? v) === normTitle(title))) course.videos.push(video || title)
  // 旧回收站可能保存了 Obsidian 修订版。保留原始字节，冲突时另存。
  const file = content == null
    ? writeNoteFile(view.notesDir, { subject, title, body: block.body })
    : matchingNoteFiles(view.notesDir, subject, title).find(m => m.content === content)?.path
      ?? createNoteFile(view.notesDir, subject, title, content)
  if (entry) ledger.notes[key] = { ...entry, noteFile: file }
  const originals = [view.ledgerPath, view.statePath, manual.file].map(f => [f, existsSync(f) ? readFileSync(f) : null])
  try {
    writeLedger(view.ledgerPath, ledger)
    writeCourseState(view.statePath, state)
    writeManual(view.manualsDir, subject, manual)
  } catch (error) {
    for (const [f, data] of originals) {
      if (data === null) rmSync(f, { force: true })
      else atomicWrite(f, data)
    }
    throw error
  }
  rmSync(path)
  const docx = await regenerateDocx({ manualsDir: view.manualsDir, outputDir: view.outputDir, subject })
  const index = await regenerateIndex({ manualsDir: view.manualsDir, outputDir: view.outputDir, state })
  return { ok: true, message: docx.ok && index.ok ? '已还原' : '已还原正文，请检查 Word 和索引' }
}

export async function deleteNote(view, { subject, title }) {
  const manual = readManual(view.manualsDir, subject)
  const idx = manual.blocks.findIndex((b) => normTitle(b.title) === normTitle(title))
  if (idx === -1) return { ok: false, error: '手册里找不到这篇笔记：' + subject + ' / ' + title }
  const state = readCourseState(view.statePath)
  const file = findNoteFile(view.notesDir, subject, title)
  const course = state.subjects[subject]
  const record = {
    subject, block: manual.blocks[idx], index: idx,
    course: { ...course, videos: undefined },
    video: course?.videos?.find(v => normTitle(v?.title ?? v) === normTitle(title)),
    entry: readLedger(view.ledgerPath).notes[noteKey(subject, title)],
    content: file ? readFileSync(file, 'utf8') : null,
  }
  const path = join(trashDir(view), Date.now() + '.json')
  if (existsSync(path)) throw new Error('请稍后重试')
  atomicWrite(path, JSON.stringify(record))
  manual.blocks.splice(idx, 1)
  writeManual(view.manualsDir, subject, manual)
  if (state.subjects[subject] && Array.isArray(state.subjects[subject].videos)) {
    state.subjects[subject].videos = state.subjects[subject].videos.filter((v) => normTitle(v) !== normTitle(title))
    if (state.subjects[subject].videos.length === 0) delete state.subjects[subject]
  }
  writeCourseState(view.statePath, state)
  removeLedgerKey(view.ledgerPath, noteKey(subject, title))
  const removedFile = false
  const docx = existsSync(manualsPath(view.manualsDir, subject))
    ? await regenerateDocx({ manualsDir: view.manualsDir, outputDir: view.outputDir, subject })
    : { ok: false, error: '学科手册已空，跳过 docx' }
  const index = await regenerateIndex({ manualsDir: view.manualsDir, outputDir: view.outputDir, state })
  return { ok: true, subject, title, removedFile, docx, index }
}

/**
 * 往某个学科手册追加一篇笔记（批量导入用）：手册块 + state.json + 笔记中心单篇。
 * 与 coursemap 的 appendVideo 语义一致（重排学科总览、更新 index 由调用方决定时机）。
 * @returns {{ok:true, noteFile:string, subject:string, title:string} | {ok:false, duplicate?:true, error:string}}
 */
export function appendNote(view, { subject, title, body }) {
  const cleaned = String(body || '').replace(/\s+$/, '')
  if (cleaned.indexOf('## ') !== 0) return { ok: false, error: '笔记正文必须以 "## 标题" 开头' }
  const manual = readManual(view.manualsDir, subject)
  if (manual.blocks.some((block) => normTitle(block.title) === normTitle(title))) {
    return { ok: false, duplicate: true, error: '学科「' + subject + '」里已有同名笔记：' + title }
  }
  const noteFile = writeNoteFile(view.notesDir, { subject, title, body: cleaned })
  manual.blocks.push({ title, body: cleaned })
  writeManual(view.manualsDir, subject, manual)
  const state = readCourseState(view.statePath)
  if (!state.subjects[subject]) state.subjects[subject] = { createdAt: Date.now(), videos: [] }
  if (!state.subjects[subject].videos.some((video) => normTitle(video) === normTitle(title))) {
    state.subjects[subject].videos.push(title)
  }
  writeCourseState(view.statePath, state)
  return { ok: true, noteFile, subject, title }
}

/** 批量重生成若干学科的 Word + 课程总览（批量导入收尾用；失败只回报不抛）。 */
export async function regenerateAll({ manualsDir, outputDir, statePath, subjects }) {
  const results = []
  const target = Array.isArray(subjects) && subjects.length > 0
    ? subjects
    : Object.keys(readCourseState(statePath).subjects || {})
  for (const subject of target) {
    if (!existsSync(manualsPath(manualsDir, subject))) continue
    results.push({ subject, ...(await regenerateDocx({ manualsDir, outputDir, subject })) })
  }
  const index = await regenerateIndex({ manualsDir, outputDir, state: readCourseState(statePath) })
  return { results, index }
}
