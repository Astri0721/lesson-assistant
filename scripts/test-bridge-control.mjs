#!/usr/bin/env node
/**
 * test-bridge-control.mjs — 桥接插件「控制面」离线冒烟测试（不需要 DSH 在跑）
 *
 * 用一个假的 ctx（tools / loader / agentDefaultModel）+ 临时目录验证：
 *   1) apply() 能启动并写出 engine.json 心跳；
 *   2) 控制文件的 enabled / pollIntervalMs / stablePolls 会被热写进 coursemap 条目的 config；
 *   3) 幂等：值没变时不重复调用 entry.update（否则每次都会重跑 coursemap 的 apply 重生成 docx）；
 *   4) 控制文件改动后能再次生效，且不丢其它配置项（如 outputDir）。
 *
 * 用法：node scripts/test-bridge-control.mjs
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const PLUGIN = join(ROOT, 'plugin', 'dsh-course-notes', 'lib', 'index.js')
const TEMP = join(ROOT, '.state', 'test-control')
const FENCE = String.fromCharCode(96).repeat(3)

let failures = 0
function ok(text) { console.log('  ✅ ' + text) }
function bad(text) { failures += 1; console.log('  ❌ ' + text) }
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function prepare() {
  rmSync(TEMP, { recursive: true, force: true })
  mkdirSync(join(TEMP, 'manuals'), { recursive: true })
  mkdirSync(join(TEMP, 'notes'), { recursive: true })
  mkdirSync(join(TEMP, 'state'), { recursive: true })
  writeFileSync(join(TEMP, 'manuals', '测试学科.md'), [
    '# 测试学科 学习手册',
    '',
    '<!-- OVERVIEW_START -->',
    '## 学科总览',
    FENCE + 'mermaid',
    'mindmap',
    '  root((测试学科))',
    FENCE,
    '<!-- OVERVIEW_END -->',
    '',
    '---',
    '',
    '## 测试视频',
    '',
    '> 测试用笔记',
    '',
    '### 核心知识点',
    '- **要点一**',
    '  - 细节',
    '',
  ].join('\n'), 'utf8')
  writeFileSync(join(TEMP, 'state', 'app-control.json'), JSON.stringify({
    version: 1, enabled: true, pollIntervalMs: 20000, stablePolls: 3, bridgePollMs: 2000, deliverEnabled: false, requests: [],
  }, null, 2), 'utf8')
}

function makeCtx(recorder) {
  const entry = {
    options: {
      id: 'dsh-video-coursemap',
      name: 'dsh-video-coursemap',
      config: { outputDir: 'X:/tmp/maps', pollIntervalMs: 15000, stablePolls: 2, fetchContent: true },
    },
    async update(patch) {
      if (patch && patch.config) {
        recorder.updates.push({ ...patch.config })
        entry.options.config = { ...entry.options.config, ...patch.config }
      }
    },
  }
  const loader = { entries: function* () { yield entry }, resolve: () => entry }
  const disposers = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    get(name) {
      if (name === 'loader') return loader
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) }
      return undefined
    },
    tools: {
      register: () => () => {},
      get: (name) => (name === 'de_session' ? { execute: async () => ({ ok: false, message: 'stub' }) } : undefined),
    },
  }
  return { ctx, entry, disposers }
}

async function main() {
  console.log('桥接插件控制面冒烟测试')
  if (!existsSync(PLUGIN)) { bad('插件文件不存在：' + PLUGIN); return }
  prepare()
  const recorder = { updates: [] }
  const { ctx, entry, disposers } = makeCtx(recorder)
  const mod = await import(pathToFileURL(PLUGIN).href + '?t=' + Date.now())

  mod.apply(ctx, {
    manualsDir: join(TEMP, 'manuals'),
    notesDir: join(TEMP, 'notes'),
    stateDir: join(TEMP, 'state'),
    deliverCwd: TEMP,
    pollMs: 2000,
    settleMs: 0,
    deliverEnabled: false,
    deliverExisting: false,
    maxDeliverPerPoll: 1,
    retryLimit: 3,
    notifyWeb: false,
  })
  await sleep(1200)

  const enginePath = join(TEMP, 'state', 'engine.json')
  if (existsSync(enginePath)) {
    const engine = JSON.parse(readFileSync(enginePath, 'utf8'))
    ok('心跳已写出：coursemap.entryFound=' + engine.coursemap.entryFound + ' applied.enabled=' + engine.applied.enabled + ' bridge.pollMs=' + engine.bridge.pollMs)
    if (engine.coursemap.entryFound === true) ok('通过 loader 找到了 coursemap 条目')
    else bad('没找到 coursemap 条目（entryFound=' + engine.coursemap.entryFound + '）')
  } else {
    bad('没有写出 engine.json 心跳')
  }

  const first = recorder.updates[0]
  if (first && first.enabled === true && first.pollIntervalMs === 20000 && first.stablePolls === 3) {
    ok('首轮热更新参数正确：enabled=' + first.enabled + ' pollIntervalMs=' + first.pollIntervalMs + ' stablePolls=' + first.stablePolls)
  } else {
    bad('首轮热更新参数不对：' + JSON.stringify(first))
  }
  const updatesBefore = recorder.updates.length
  await sleep(2600)
  if (recorder.updates.length === updatesBefore) ok('幂等：值没变时不再调用 entry.update（当前 ' + updatesBefore + ' 次）')
  else bad('幂等失败：等待期间又调用了 ' + (recorder.updates.length - updatesBefore) + ' 次 entry.update')

  writeFileSync(join(TEMP, 'state', 'app-control.json'), JSON.stringify({
    version: 1, enabled: false, pollIntervalMs: 45000, stablePolls: 1, bridgePollMs: 2500, deliverEnabled: true, requests: [],
  }, null, 2), 'utf8')
  await sleep(2600)
  const last = recorder.updates[recorder.updates.length - 1]
  if (last && last.enabled === false && last.pollIntervalMs === 45000 && last.stablePolls === 1) {
    ok('控制文件改动被热应用：enabled=false pollIntervalMs=45000 stablePolls=1')
  } else {
    bad('控制文件改动未生效：' + JSON.stringify(last))
  }
  const engine2 = JSON.parse(readFileSync(enginePath, 'utf8'))
  if (engine2.applied.enabled === false) ok('心跳里的 applied.enabled 同步为 false')
  else bad('心跳 applied.enabled 没同步：' + engine2.applied.enabled)
  if (entry.options.config.outputDir === 'X:/tmp/maps') ok('保留了未受控的配置项（outputDir）')
  else bad('把不相关的配置项弄丢了：' + JSON.stringify(entry.options.config))

  for (const dispose of disposers) { try { dispose() } catch { /* 忽略 */ } }
  console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项')
  if (failures > 0) process.exit(1)
}

main().catch((error) => { console.error('测试异常：' + (error && error.message ? error.message : error)); process.exit(1) })
