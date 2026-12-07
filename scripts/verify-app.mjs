#!/usr/bin/env node
/**
 * verify-app.mjs — 课程助手应用离线自检
 *
 * 检查项：
 *  1. 工作区关键目录/文件是否存在；
 *  2. 桥接插件模块能否被 import，导出是否齐全（name/inject/apply/DEFAULTS）；
 *  3. 每份学科手册能切出多少笔记块、台账覆盖情况；
 *  4. 笔记中心文件数、台账 delivered/baseline/failed 统计；
 *  5. 环境侧提示（python-docx 是否可用、profile 补丁是否指向工作区）。
 *
 * 用法：node scripts/verify-app.mjs
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const MAP = join(ROOT, '知识地图')
const MANUALS = join(MAP, '.state', 'manuals')
const NOTES = join(ROOT, '笔记中心')
const LEDGER = join(ROOT, '.state', 'delivered.json')
const PLUGIN = join(ROOT, 'plugin', 'dsh-course-notes', 'lib', 'index.js')
const PROFILE_PATCH = 'C:\\Users\\13914\\.dsh\\profiles\\web\\cordis.patch.yml'
const CONTROL = join(ROOT, '.state', 'app-control.json')
const ENGINE = join(ROOT, '.state', 'engine.json')
const CORE = join(ROOT, 'shared', 'notes-core.mjs')
const PANEL_SERVER = join(ROOT, 'backend', 'lesson-assistant', 'dist', 'main.js')
const PANEL_HTML = join(ROOT, 'frontend', 'lesson-assistant', 'dist', 'index.html')
const LAUNCHER = join(ROOT, 'scripts', 'launch.vbs')
const FE_RENDERER = join(ROOT, 'frontend', 'lesson-assistant', 'src', 'utils', 'md.ts')
const SHORTCUT = join(process.env.USERPROFILE || '', 'Desktop', '课程助手.lnk')
const PANEL_URL = 'http://127.0.0.1:43130'
const BILI_CORE = join(ROOT, 'shared', 'bili.mjs')
const IMPORT_JOB = join(ROOT, '.state', 'import-job.json')
const IMPORT_STATUS = join(ROOT, '.state', 'import-status.json')
const INSTALLED_PLUGIN = 'C:\\Users\\13914\\.dsh\\profiles\\web\\node_modules\\dsh-course-notes\\lib\\index.js'

let failures = 0
let warnings = 0
let warningsNote = false

function ok(text) { console.log('  ✅ ' + text) }
function warn(text) { warnings += 1; console.log('  ⚠️  ' + text) }
function bad(text) { failures += 1; console.log('  ❌ ' + text) }
function section(text) { console.log('\n' + text) }

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** 磁盘兜底探测 python-docx（沙箱里 spawnSync 管道会被拒，不能作为唯一判据）。 */
function findDocxOnDisk() {
  const roots = []
  if (process.env.LOCALAPPDATA) {
    roots.push(join(process.env.LOCALAPPDATA, 'Programs', 'Python'))
    roots.push(join(process.env.LOCALAPPDATA, 'Python'))
  }
  for (const drive of ['D:', 'C:', 'E:']) roots.push(drive + '\\Python 2026\\Python')
  const extra = ['D:\\Python 2026\\Python\\Lib\\site-packages\\docx\\__init__.py']
  for (const p of extra) if (existsSync(p)) return p
  for (const root of roots) {
    try {
      for (const entry of readdirSync(root)) {
        const candidate = join(root, entry, 'Lib', 'site-packages', 'docx', '__init__.py')
        if (existsSync(candidate)) return candidate
      }
    } catch { /* 目录不存在就跳过 */ }
  }
  return null
}

function normTitle(title) {
  return String(title || '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function splitNotes(text) {
  const parts = String(text).split(/\n\n---\n\n/)
  const notes = []
  for (const piece of parts) {
    const t = piece.replace(/^\s+/, '').replace(/\s+$/, '')
    if (t === '') continue
    if (t.slice(0, 3) === '## ') notes.push(t)
    else if (notes.length > 0) notes[notes.length - 1] = notes[notes.length - 1] + '\n\n---\n\n' + t
  }
  return notes.filter((b) => b.split('\n')[0].indexOf('学科总览') === -1)
}

async function main() {
  section('1. 工作区结构')
  for (const [label, path] of [
    ['知识地图目录', MAP],
    ['手册源目录', MANUALS],
    ['笔记中心', NOTES],
    ['桥接插件', PLUGIN],
    ['应用 README', join(ROOT, 'README.md')],
    ['后端入口 dist/main.js', PANEL_SERVER],
    ['前端产物 dist/index.html', PANEL_HTML],
    ['启动器 launch.vbs', LAUNCHER],
    ['笔记核心 notes-core', CORE],
    ['B站对接 bili.mjs', BILI_CORE],
  ]) {
    if (existsSync(path)) ok(label + '：' + path)
    else bad(label + ' 缺失：' + path)
  }

  section('2. 桥接插件模块')
  if (existsSync(PLUGIN)) {
    try {
      const mod = await import(pathToFileURL(PLUGIN).href)
      if (mod.name === 'dsh-course-notes') ok('导出 name = ' + mod.name)
      else bad('导出 name 异常：' + String(mod.name))
      if (Array.isArray(mod.inject) && mod.inject.includes('tools')) ok('导出 inject = ' + JSON.stringify(mod.inject))
      else bad('导出 inject 必须含 tools，实际：' + JSON.stringify(mod.inject))
      if (typeof mod.apply === 'function') ok('导出 apply() 可用')
      else bad('缺少导出 apply()')
      if (mod.DEFAULTS && typeof mod.DEFAULTS === 'object') ok('导出 DEFAULTS（' + Object.keys(mod.DEFAULTS).length + ' 项配置）')
      else bad('缺少导出 DEFAULTS')
    } catch (error) {
      bad('import 失败：' + (error && error.message ? error.message : String(error)))
    }
  }

  section('3. 手册与笔记块')
  let noteCount = 0
  const manualKeys = new Set()
  if (existsSync(MANUALS)) {
    for (const file of readdirSync(MANUALS).filter((f) => f.toLowerCase().endsWith('.md') && f !== 'index.md')) {
      const subject = file.slice(0, -3)
      const notes = splitNotes(readFileSync(join(MANUALS, file), 'utf8'))
      noteCount += notes.length
      const titles = notes.map((b) => b.split('\n')[0].replace(/^##\s*/, '').trim())
      const uniqueTitles = new Set(titles.map(normTitle))
      titles.forEach((t) => manualKeys.add(subject + '#' + normTitle(t)))
      const dupNote = titles.length === uniqueTitles.size ? '' : '（含 ' + (titles.length - uniqueTitles.size) + ' 个同标题重复块，建议跑 dedupe-manuals.mjs）'
      ok(file + '：' + notes.length + ' 个笔记块 / ' + uniqueTitles.size + ' 个唯一标题' + dupNote)
      if (titles.length !== uniqueTitles.size) warningsNote = true
    }
    if (noteCount === 0) warn('手册里一个笔记块都没解析出来（coursemap 还没生成过笔记？）')
  }

  section('4. 笔记中心与台账')
  let noteFiles = 0
  if (existsSync(NOTES)) {
    const walk = (dir) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) walk(full)
        else if (entry.toLowerCase().endsWith('.md')) noteFiles += 1
      }
    }
    walk(NOTES)
    ok('笔记中心 Markdown 文件：' + noteFiles + ' 份')
  }
  if (existsSync(LEDGER)) {
    try {
      const ledger = JSON.parse(readFileSync(LEDGER, 'utf8'))
      const entries = Object.values(ledger.notes || {})
      const counts = { delivered: 0, baseline: 0, failed: 0, gaveup: 0 }
      for (const e of entries) if (counts[e.status] !== undefined) counts[e.status] += 1
      ok('台账：共 ' + entries.length + ' 条（delivered ' + counts.delivered + ' / baseline ' + counts.baseline + ' / failed ' + counts.failed + ' / gaveup ' + counts.gaveup + '），primed=' + (ledger.primed === true))
      const ledgerKeys = new Set(entries.map((e) => String(e.subject || '') + '#' + normTitle(e.title)))
      const missing = [...manualKeys].filter((k) => !ledgerKeys.has(k))
      if (missing.length === 0) ok('手册里每节课都在台账里（不会重复投递）')
      else warn('有 ' + missing.length + ' 节课尚未进台账（下一轮 tick 会处理）')
    } catch (error) {
      bad('台账解析失败：' + (error && error.message ? error.message : String(error)))
    }
  } else {
    warn('台账不存在（' + LEDGER + '）：插件还没跑过第一轮')
  }

  section('5. 环境侧提示')
  // 注意：本脚本常常跑在 DSH 沙箱里，node 的 spawnSync 管道 stdio 会被拒（EPERM）——
  // 那是沙箱边界，不代表 python-docx 缺失。所以先试 spawnSync，被拒则退回磁盘探测 site-packages。
  const py = spawnSync('python', ['-c', 'import docx; print(getattr(docx, "__version__", "ok"))'], { encoding: 'utf8' })
  if (py.status === 0) {
    ok('python-docx 可用：' + String(py.stdout || '').trim())
  } else if (py.error !== undefined && String(py.error.message || '').indexOf('EPERM') !== -1) {
    const found = findDocxOnDisk()
    if (found !== null) ok('python-docx 已安装（沙箱内无法管道探测，磁盘探测命中）：' + found)
    else warn('沙箱内无法探测 python-docx（EPERM）；请手动确认：python -c "import docx"')
  } else {
    const found = findDocxOnDisk()
    if (found !== null) ok('python-docx 已安装（磁盘探测命中）：' + found)
    else bad('python-docx 不可用 → coursemap 的 Word 输出会失败，并会重复追加同一笔记（执行 python -m pip install python-docx）')
  }
  if (existsSync(PROFILE_PATCH)) {
    const patch = readFileSync(PROFILE_PATCH, 'utf8')
    if (patch.indexOf('dsh-course-notes') !== -1) ok('profile 补丁已挂载 dsh-course-notes')
    else bad('profile 补丁里没有 dsh-course-notes 行：' + PROFILE_PATCH)
    if (patch.indexOf(ROOT) !== -1) ok('profile 补丁把输出目录指向工作区')
    else bad('profile 补丁未见工作区路径（coursemap outputDir 未指到 ' + ROOT + '）')
  } else {
    warn('profile 补丁不存在：' + PROFILE_PATCH)
  }

  section('6. 控制台（面板 + 开关 + 快捷方式）')
  if (existsSync(CONTROL)) {
    try {
      const control = JSON.parse(readFileSync(CONTROL, 'utf8'))
      ok('控制文件：enabled=' + control.enabled + ' pollIntervalMs=' + control.pollIntervalMs + ' stablePolls=' + control.stablePolls + ' bridgePollMs=' + control.bridgePollMs + ' deliverEnabled=' + control.deliverEnabled)
      const problems = []
      if (typeof control.enabled !== 'boolean') problems.push('enabled 必须是布尔值')
      if (!(control.pollIntervalMs >= 5000 && control.pollIntervalMs <= 120000)) problems.push('pollIntervalMs 超出 5000-120000')
      if (!(control.stablePolls >= 1 && control.stablePolls <= 5)) problems.push('stablePolls 超出 1-5')
      if (!(control.bridgePollMs >= 2000 && control.bridgePollMs <= 60000)) problems.push('bridgePollMs 超出 2000-60000')
      if (problems.length === 0) ok('控制文件字段范围合法')
      else bad('控制文件字段异常：' + problems.join('；'))
      const queued = Array.isArray(control.requests) ? control.requests.length : 0
      if (queued > 0) warn('控制文件里还有 ' + queued + ' 条未执行请求（引擎上线后由桥接执行）')
    } catch (error) {
      bad('控制文件解析失败：' + (error && error.message ? error.message : String(error)))
    }
  } else {
    warn('控制文件不存在（面板还没保存过设置；桥接按默认值 + profile 配置运行）')
  }
  if (existsSync(ENGINE)) {
    try {
      const engine = JSON.parse(readFileSync(ENGINE, 'utf8'))
      const age = Date.now() - Number(engine.ts || 0)
      const cm = engine.coursemap || {}
      if (age < 20000) ok('引擎心跳新鲜（' + Math.round(age / 1000) + 's 前）：entryFound=' + cm.entryFound + ' applied.enabled=' + (engine.applied || {}).enabled + ' guard=' + engine.cordisYmlGuard)
      else warn('引擎心跳已过期 ' + Math.round(age / 1000) + 's（DSH 没开，或桥接插件没加载）')
      if (cm.entryFound === false) warn('桥接没找到 coursemap 条目：开关只能写控制文件，需重启 DSH')
      let ctrlEnabled = null
      try { ctrlEnabled = JSON.parse(readFileSync(CONTROL, 'utf8')).enabled } catch { ctrlEnabled = null }
      if (cm.enabled !== undefined && typeof ctrlEnabled === 'boolean' && cm.enabled !== ctrlEnabled) {
        warn('控制文件 enabled=' + ctrlEnabled + ' 与引擎生效 ' + cm.enabled + ' 不一致（等 2s 同步，或桥接未加载）')
      }
      if (engine.cordisYmlGuard === 'restored') warn('cordis.yml 护栏曾触发恢复（loader 写回过组合结果，已还原）')
    } catch (error) {
      bad('引擎心跳解析失败：' + (error && error.message ? error.message : String(error)))
    }
  } else {
    warn('引擎心跳不存在（桥接插件还没在 DSH 里跑过一轮）')
  }
  try {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 1500)
    const res = await fetch(PANEL_URL + '/api/health', { signal: ac.signal })
    clearTimeout(timer)
    const data = await res.json()
    if (data.ok) ok('面板在线：' + PANEL_URL)
    else warn('面板返回异常：' + JSON.stringify(data))
  } catch {
    warn('面板未运行（双击桌面「课程助手」，或运行 scripts\launch.vbs 启动）')
  }
  if (existsSync(SHORTCUT)) ok('桌面快捷方式：' + SHORTCUT)
  else warn('桌面快捷方式不存在：' + SHORTCUT)

  section('7. 解析一致性（面板核心 vs 插件分块）')
  if (existsSync(CORE)) {
    try {
      const core = await import(pathToFileURL(CORE).href + '?t=' + Date.now())
      let mismatches = 0
      let checked = 0
      if (existsSync(MANUALS)) {
        for (const file of readdirSync(MANUALS).filter((x) => x.toLowerCase().endsWith('.md') && x !== 'index.md')) {
          const subject = file.slice(0, -3)
          const text = readFileSync(join(MANUALS, file), 'utf8')
          const mine = splitNotes(text).map((b) => b.split('\n')[0].replace(/^##\s*/, '').trim())
          const parsed = core.splitManual(text)
          const theirs = parsed.blocks.map((b) => b.title)
          checked += 1
          if (mine.join('|') !== theirs.join('|')) {
            mismatches += 1
            bad('分块不一致：' + file + ' 本地=' + mine.length + ' 份/核心=' + theirs.length + ' 份')
          }
          const rebuilt = core.buildManual(subject, parsed.blocks, parsed.header)
          if (rebuilt.trim() === text.trim()) ok(file + '：解析 → 重建 完全幂等')
        }
      }
      if (checked > 0 && mismatches === 0) ok('面板核心与插件分块规则一致（' + checked + ' 份手册）')
    } catch (error) {
      bad('notes-core 导入失败：' + (error && error.message ? error.message : String(error)))
    }
  }
  if (existsSync(NOTES) && typeof noteFiles === 'number' && noteFiles > 0) {
    if (noteFiles >= noteCount) ok('笔记中心文件数 ' + noteFiles + ' ≥ 手册笔记数 ' + noteCount + '（每篇都有单篇文件）')
    else warn('笔记中心只有 ' + noteFiles + ' 个文件，少于手册里的 ' + noteCount + ' 篇（历史笔记可能未落单篇）')
  }

  section('8. 批量导入（合辑 / 分P）')
  if (existsSync(BILI_CORE)) {
    try {
      const bili = await import(pathToFileURL(BILI_CORE).href + '?t=' + Date.now())
      const parsed = bili.parseInput('https://www.bilibili.com/video/BV1TD4y137mP?p=3&spm=x')
      if (parsed.ok && parsed.bvid === 'BV1TD4y137mP' && parsed.page === 3) ok('链接解析正确（BV + ?p=N）')
      else bad('链接解析不对：' + JSON.stringify(parsed))
      const bad = bili.parseInput('随便一段文字')
      if (bad.ok === false) ok('非法输入被拒绝')
      else bad('非法输入没被拒绝')
      const fav = bili.parseInput('https://www.bilibili.com/list/ml123456')
      if (fav.ok === false && fav.error.indexOf('收藏夹') !== -1) ok('收藏夹链接给出明确不支持提示')
      else bad('收藏夹提示不对：' + JSON.stringify(fav))
    } catch (error) {
      bad('bili.mjs 导入失败：' + (error && error.message ? error.message : String(error)))
    }
  }
  if (existsSync(INSTALLED_PLUGIN)) {
    const installed = readFileSync(INSTALLED_PLUGIN, 'utf8')
    if (installed.indexOf('maybeRunImport') !== -1 && installed.indexOf('import-job.json') !== -1) {
      ok('已安装的桥接插件带批量导入执行器（' + Math.round(statSync(INSTALLED_PLUGIN).size / 1024) + 'KB）')
    } else {
      warn('已安装的桥接插件还是旧版（无导入执行器）：需要 dsh plugin add 重装 + 重启 DSH')
    }
  } else {
    warn('没找到已安装的桥接插件：' + INSTALLED_PLUGIN)
  }
  if (existsSync(IMPORT_JOB)) {
    try {
      const job = JSON.parse(readFileSync(IMPORT_JOB, 'utf8'))
      ok('导入任务：' + job.id + ' · ' + job.episodes.length + ' 集 · cancel=' + job.cancel)
      if (existsSync(IMPORT_STATUS)) {
        const status = JSON.parse(readFileSync(IMPORT_STATUS, 'utf8'))
        if (status.jobId === job.id) ok('导入状态：' + status.state + ' ' + status.done + '/' + status.total + (status.lastError ? '（' + status.lastError + '）' : ''))
        else warn('状态文件与任务不匹配（引擎会重新初始化）')
      } else {
        warn('没有导入状态文件（引擎还没领取任务）')
      }
    } catch (error) {
      bad('导入任务解析失败：' + (error && error.message ? error.message : String(error)))
    }
  } else {
    ok('当前没有挂起的导入任务')
  }

  section('9. 笔记模板增强（表格/公式/高亮）')
  const installedCoursemap = 'C:\\Users\\13914\\.dsh\\profiles\\web\\node_modules\\dsh-video-coursemap\\lib\\index.js'
  const markers = ['本章节重点公式', '表格与结构图', '==🟡️']
  if (existsSync(installedCoursemap)) {
    const text = readFileSync(installedCoursemap, 'utf8')
    const missing = markers.filter((m) => text.indexOf(m) === -1)
    if (missing.length === 0) ok('已装 coursemap 提示词含三项增强标记')
    else bad('已装 coursemap 提示词缺：' + missing.join('、') + ' → 运行 node scripts/apply-patches.mjs')
  } else {
    warn('找不到已装 coursemap（跳过提示词检查）')
  }
  if (existsSync(PLUGIN)) {
    const text = readFileSync(PLUGIN, 'utf8')
    const missing = markers.filter((m) => text.indexOf(m) === -1)
    if (missing.length === 0) ok('桥接插件提示词含三项增强标记（工作区源码）')
    else bad('桥接插件提示词缺：' + missing.join('、'))
  }
  const md2docxPatch = join(ROOT, 'patches', 'md2docx.py')
  const md2docxInstalled = 'C:\\Users\\13914\\.dsh\\profiles\\web\\node_modules\\dsh-video-coursemap\\scripts\\md2docx.py'
  if (existsSync(md2docxPatch) && existsSync(md2docxInstalled)) {
    const same = readFileSync(md2docxPatch, 'utf8') === readFileSync(md2docxInstalled, 'utf8')
    if (same) ok('md2docx.py 安装副本与 patches 版一致（表格/高亮/公式渲染已就位）')
    else warn('md2docx.py 安装副本与 patches 版不一致 → 运行 node scripts/apply-patches.mjs')
  }
  if (existsSync(FE_RENDERER)) {
    const renderer = readFileSync(FE_RENDERER, 'utf8')
    const renderMarkers = ['<mark>', 'math-block', '<table>', '==(']
    const missing = renderMarkers.filter((m) => renderer.indexOf(m) === -1)
    if (missing.length === 0) ok('前端预览渲染器支持表格/高亮/公式')
    else warn('前端渲染器缺：' + missing.join('、'))
  }
  section('10. 高亮归一化（==🟡️== 成对修复）')
  const HIGHLIGHT = join(ROOT, 'shared', 'highlight.mjs')
  if (existsSync(HIGHLIGHT)) {
    try {
      const hl = await import(pathToFileURL(HIGHLIGHT).href + '?t=' + Date.now())
      const vectors = [
        ['- 甲：==看幂次，上大无穷下大零==', '- 甲：==🟡️看幂次，上大无穷下大零=='],
        ['- 乙：==🟡️只适用于乘除', '- 乙：==🟡️只适用于乘除=='],
        ['- 丙：🟡️口诀==', '- 丙：==🟡️口诀=='],
        ['- 丁：🟡️两侧都缺。', '- 丁：==🟡️两侧都缺==。'],
      ]
      let bad = 0
      for (const [input, expect] of vectors) {
        if (hl.normalizeHighlights(input) !== expect) bad += 1
      }
      if (bad === 0) ok('shared/highlight.mjs 四个关键修复向量全部通过')
      else bad('高亮归一化关键向量失败 ' + bad + ' 条')
    } catch (error) {
      bad('highlight.mjs 导入失败：' + (error && error.message ? error.message : String(error)))
    }
  } else {
    bad('缺少 shared/highlight.mjs')
  }
  const cm2 = 'C:\\Users\\13914\\.dsh\\profiles\\web\\node_modules\\dsh-video-coursemap\\lib\\index.js'
  if (existsSync(cm2)) {
    const text = readFileSync(cm2, 'utf8')
    if (text.includes('TRAIL_PUNCT_HL')) ok('已装 coursemap 的高亮归一化已升级 v2')
    else warn('已装 coursemap 的高亮归一化还是 v1 → 运行 node scripts/apply-patches.mjs')
  }

  section('结果')
  console.log('失败 ' + failures + ' 项，警告 ' + warnings + ' 项')
  if (failures > 0) process.exit(1)
}

main().catch((error) => {
  console.error('自检异常：' + (error && error.message ? error.message : String(error)))
  process.exit(1)
})
