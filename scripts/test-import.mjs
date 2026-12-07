#!/usr/bin/env node
/**
 * test-import.mjs — 批量导入（合辑/分P 逐集补笔记）离线测试
 *
 * 用假 ctx（llm 分类/总结返回固定文本）+ 假 bili 模块 + 临时目录，验证：
 *   1) 任务文件出现后，桥接按集串行处理并写 import-status.json；
 *   2) 每集都会：LLM 分类 → LLM 总结 → 追加进学科手册 → state.json 记录 → 笔记中心落单篇；
 *   3) 台账默认写 baseline（不自动开新会话）；
 *   4) 重复集（同名笔记）标记 skipped，不重复追加；
 *   5) cancel:true 时在下一集之间停下，状态变 cancelled。
 *
 * 用法：node scripts/test-import.mjs
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const PLUGIN = join(ROOT, 'plugin', 'dsh-course-notes', 'lib', 'index.js')
const NOTES_CORE = join(ROOT, 'shared', 'notes-core.mjs')
const TEMP = join(ROOT, '.state', 'test-import')
const FENCE = String.fromCharCode(96).repeat(3)

let failures = 0
function ok(text) { console.log('  ✅ ' + text) }
function bad(text) { failures += 1; console.log('  ❌ ' + text) }
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function prepare() {
  rmSync(TEMP, { recursive: true, force: true })
  mkdirSync(join(TEMP, 'maps', '.state', 'manuals'), { recursive: true })
  mkdirSync(join(TEMP, 'notes'), { recursive: true })
  mkdirSync(join(TEMP, 'state'), { recursive: true })
  writeFileSync(join(TEMP, 'maps', '.state', 'state.json'), JSON.stringify({ subjects: {}, seen: {} }, null, 2), 'utf8')
  // 假 bili 模块
  writeFileSync(join(TEMP, 'bili-stub.mjs'), [
    'export async function fetchEpisodeContent(input) {',
    '  return { bvid: input.bvid, cid: input.cid || 111, aid: 222, desc: "课程简介：本节讲解基础概念", tags: ["测试标签"],',
    '    danmaku: ["讲得真清楚", "这个图好懂"], comments: ["求课件"], transcript: "" }',
    '}',
    'export function parseInput(input) { return { ok: true, kind: "bvid", bvid: String(input) } }',
    'export async function resolveInput(input) { return { ok: true, collection: { title: "stub" }, episodes: [] } }',
  ].join('\n'), 'utf8')
}

function fakeLlm() {
  return {
    listProviders: () => [{ id: 'deepseek-official', models: [{ id: 'deepseek-flash' }] }],
    stream({ messages }) {
      const prompt = String(messages && messages[0] && messages[0].content[0] ? messages[0].content[0].text : '')
      let text
      if (prompt.indexOf('"isCourse"') !== -1) {
        const m = /本节标题：("(?:[^"\\]|\\.)*")/.exec(prompt)
        const raw = m ? JSON.parse(m[1]) : '未命名'
        text = JSON.stringify({ isCourse: true, subject: '测试导入', title: raw, keywords: ['概念', '示例'] })
      } else {
        const m = /本节标题：(.+)/.exec(prompt)
        const title = m ? m[1].trim() : '未命名'
        text = ['## ' + title, '', '> 一节测试笔记（离线桩）', '', '### 核心知识点', '- **要点**', '  - 细节', '', '### 弹幕与评论讨论焦点', '- 观众觉得讲得清楚', '', '### 思维导图', FENCE + 'mermaid', 'mindmap', '  root((' + title + '))', '    要点', FENCE].join('\n')
      }
      return (async function* () { yield { type: 'text-delta', text } })()
    },
  }
}

function makeCtx(recorder) {
  const entry = {
    options: { id: 'dsh-video-coursemap', name: 'dsh-video-coursemap', config: { outputDir: 'X:/tmp', pollIntervalMs: 15000, stablePolls: 2 } },
    async update(patch) { if (patch && patch.config) entry.options.config = { ...entry.options.config, ...patch.config } },
  }
  const loader = { entries: function* () { yield entry }, resolve: () => entry }
  const disposers = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    get(name) {
      if (name === 'loader') return loader
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) }
      if (name === 'llm') return ctx.llm
      return undefined
    },
    llm: fakeLlm(),
    tools: { register: () => () => {}, get: (name) => (name === 'de_session' ? { execute: async () => ({ ok: true, sessionId: 'session-stub' }) } : undefined) },
  }
  return { ctx, entry, disposers }
}

function writeJob(payload) {
  writeFileSync(join(TEMP, 'state', 'import-job.json'), JSON.stringify(payload, null, 2), 'utf8')
}
function readStatus() {
  const file = join(TEMP, 'state', 'import-status.json')
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8'))
}
async function waitFor(predicate, timeoutMs, label) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const status = readStatus()
    if (status && predicate(status)) return status
    await sleep(300)
  }
  return null
}

async function main() {
  console.log('批量导入离线测试')
  if (!existsSync(PLUGIN) || !existsSync(NOTES_CORE)) { bad('缺少插件或 notes-core'); return }
  prepare()
  const { ctx, disposers } = makeCtx({})
  const mod = await import(pathToFileURL(PLUGIN).href + '?t=' + Date.now())
  mod.apply(ctx, {
    manualsDir: join(TEMP, 'maps', '.state', 'manuals'),
    notesDir: join(TEMP, 'notes'),
    stateDir: join(TEMP, 'state'),
    outputDir: join(TEMP, 'maps'),
    deliverCwd: TEMP,
    pollMs: 600000,
    settleMs: 0,
    deliverEnabled: false,
    deliverExisting: false,
    notifyWeb: false,
    notesCoreUrl: pathToFileURL(NOTES_CORE).href,
    biliCoreUrl: pathToFileURL(join(TEMP, 'bili-stub.mjs')).href,
    importRegenerateEvery: 5,
  })
  await sleep(600)

  // 1) 两集正常导入
  writeJob({
    id: 'imp-test-1',
    createdAt: Date.now(),
    cancel: false,
    options: { autoDeliver: false },
    collection: { title: '测试合辑', kind: 'multipart' },
    episodes: [
      { index: 1, title: 'P1 第一讲 基础概念', bvid: 'BVtest00001', cid: 111, aid: 222 },
      { index: 2, title: 'P2 第二讲 进阶概念', bvid: 'BVtest00002', cid: 112, aid: 223 },
    ],
  })
  const done = await waitFor((s) => s.state === 'done', 30000, 'done')
  if (done) ok('两集导入完成（' + done.done + '/' + done.total + '）')
  else bad('两集导入超时未完成：' + JSON.stringify(readStatus()))

  const manual = readFileSync(join(TEMP, 'maps', '.state', 'manuals', '测试导入.md'), 'utf8')
  if (manual.indexOf('## 第一讲 基础概念') !== -1 && manual.indexOf('## 第二讲 进阶概念') !== -1) ok('学科手册里两篇笔记都在（且去掉了 P 前缀）')
  else bad('手册内容不对：' + manual.slice(0, 300))
  if (manual.indexOf('### 核心知识点') !== -1 && manual.indexOf('mermaid') !== -1) ok('Markdown 结构完整（核心知识点 + mermaid 思维导图）')
  else bad('笔记结构缺失')

  const state = JSON.parse(readFileSync(join(TEMP, 'maps', '.state', 'state.json'), 'utf8'))
  const videos = (state.subjects['测试导入'] && state.subjects['测试导入'].videos) || []
  if (videos.length === 2) ok('state.json 记录了 2 个视频条目')
  else bad('state.json videos 不对：' + JSON.stringify(videos))

  const ledger = JSON.parse(readFileSync(join(TEMP, 'state', 'delivered.json'), 'utf8'))
  const entries = Object.values(ledger.notes || {})
  if (entries.length === 2 && entries.every((e) => e.status === 'baseline')) ok('台账 2 条且状态 baseline（不会自动开新会话）')
  else bad('台账状态不对：' + JSON.stringify(entries.map((e) => e.status)))

  const noteFiles = []
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, name.name)
      if (name.isDirectory()) walk(full)
      else if (name.name.endsWith('.md')) noteFiles.push(full)
    }
  }
  walk(join(TEMP, 'notes'))
  if (noteFiles.length === 2) ok('笔记中心落了 2 份单篇文件')
  else bad('笔记中心文件数不对：' + noteFiles.length)

  // 2) 同名集重复导入 → skipped
  writeJob({
    id: 'imp-test-2',
    createdAt: Date.now(),
    cancel: false,
    options: { autoDeliver: false },
    collection: { title: '测试合辑', kind: 'multipart' },
    episodes: [{ index: 1, title: 'P1 第一讲 基础概念', bvid: 'BVtest00001', cid: 111, aid: 222 }],
  })
  const dup = await waitFor((s) => s.jobId === 'imp-test-2' && s.state === 'done', 30000)
  const dupResult = dup && dup.results && dup.results[0]
  if (dupResult && dupResult.skipped === true) ok('重复集被识别为 skipped（不重复追加）')
  else bad('重复集处理不对：' + JSON.stringify(dupResult))
  const manualAfter = readFileSync(join(TEMP, 'maps', '.state', 'manuals', '测试导入.md'), 'utf8')
  if ((manualAfter.match(/## 第一讲 基础概念/g) || []).length === 1) ok('手册里仍然只有一份')
  else bad('手册出现了重复笔记')

  // 3) cancel
  writeJob({
    id: 'imp-test-3',
    createdAt: Date.now(),
    cancel: true,
    options: { autoDeliver: false },
    collection: { title: '测试合辑', kind: 'multipart' },
    episodes: [{ index: 5, title: 'P5 第五节', bvid: 'BVtest00005', cid: 115, aid: 225 }],
  })
  const cancelled = await waitFor((s) => s.jobId === 'imp-test-3' && s.state === 'cancelled', 20000)
  if (cancelled) ok('cancel 标志生效，状态置 cancelled')
  else bad('取消失败：' + JSON.stringify(readStatus()))

  for (const dispose of disposers) { try { dispose() } catch { /* 忽略 */ } }
  console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项')
  if (failures > 0) process.exit(1)
}

main().catch((error) => { console.error('测试异常：' + (error && error.stack ? error.stack.split('\n').slice(0, 6).join(' | ') : error)); process.exit(1) })
