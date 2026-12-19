import { execFile, execFileSync, spawn } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { applyCoursemapPatches, patchSummary, type PatchResult } from './patches'
import type { AppPaths, AppSettings } from './paths'

export type PluginKey = 'coursemap' | 'memory-evolve' | 'course-notes' | 'study-notes'

export interface PluginState {
  key: PluginKey
  id: string
  name: string
  installed: boolean
  version: string
  bundleListed: boolean
  inserted: boolean
  configured: boolean
}

export interface DshEnvStatus {
  cli: string | null
  profile: string
  profileDir: string
  profileExists: boolean
  patchFile: string
  dshExe: string | null
  dshExeExists: boolean
  dshGui: string
  plugins: PluginState[]
  pythonRequired: boolean
}

export interface ConfigSyncResult {
  ok: boolean
  message: string
  changed?: boolean
  backup?: string
  skipped?: boolean
}

const PACKAGES: Record<PluginKey, { name: string; label: string; spec: string }> = {
  coursemap: {
    name: 'dsh-video-coursemap',
    label: '课程地图（dsh-video-coursemap）',
    spec: 'https://github.com/linner1224/dsh-video-coursemap/releases/download/v2.0.0/dsh-video-coursemap-2.0.0.tgz',
  },
  'memory-evolve': {
    name: 'dsh-memory-evolve',
    label: '会话编排（dsh-memory-evolve）',
    spec: 'github:csyangwen/dsh-memory-evolve',
  },
  'course-notes': {
    name: 'dsh-course-notes',
    label: '笔记桥接（dsh-course-notes）',
    spec: '',
  },
  'study-notes': {
    name: 'dsh-study-notes',
    label: '复习资料（dsh-study-notes）',
    spec: '',
  },
}

export function profileDirOf(settings: AppSettings): string {
  const envDir = process.env.DSH_PROFILE_DIR
  if (envDir && existsSync(envDir)) return envDir
  return join(homedir(), '.dsh', 'profiles', settings.dshProfile || 'web')
}

export function resolveDshCli(settings: AppSettings): string | null {
  const candidates: string[] = []
  if (settings.dshCli) candidates.push(settings.dshCli)
  if (process.env.DSH_CLI) candidates.push(process.env.DSH_CLI)
  const home = homedir()
  for (const name of ['dsh.ps1', 'dsh.cmd', 'dsh.exe']) {
    candidates.push(join(home, 'AppData', 'Local', 'pnpm', name))
    candidates.push(join(home, 'AppData', 'Roaming', 'npm', name))
  }
  try {
    const out = execFileSync('where.exe', ['dsh'], { encoding: 'utf8', timeout: 4000, windowsHide: true })
    for (const line of out.split(/\r?\n/)) {
      const t = line.trim()
      if (t) candidates.push(t)
    }
  } catch {
    /* where 找不到 */
  }
  return candidates.find((c) => c && existsSync(c)) ?? null
}

export function patchHasInsert(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^\\s*-\\s*insert:[\\s\\S]*?id:\\s*['"]?${escaped}['"]?`, 'm').test(text)
}

export function patchHasConfig(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^-\\s+id:\\s*['"]?${escaped}['"]?\\s*$`, 'm').test(text)
}

function findDshExe(settings: AppSettings): string | null {
  const candidates: string[] = []
  if (settings.dshExe) candidates.push(settings.dshExe)
  if (process.env.DSH_EXE) candidates.push(process.env.DSH_EXE)
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  candidates.push(
    join(local, 'Programs', 'DSH Desktop', 'DSH Desktop.exe'),
    join(local, 'Programs', 'DeepSeek Harness', 'DSH Desktop.exe'),
    join(local, 'Programs', 'DeepSeek Harness', 'DSH Desktop', 'DSH Desktop.exe'),
    join(local, 'Programs', 'dsh', 'DSH Desktop.exe'),
    join(local, 'Programs', 'DSH', 'DSH Desktop.exe'),
    join(programFiles, 'DSH Desktop', 'DSH Desktop.exe'),
    join(programFiles, 'DeepSeek Harness', 'DSH Desktop.exe'),
    join(programFilesX86, 'DSH Desktop', 'DSH Desktop.exe'),
  )
  for (const c of candidates) {
    if (c && existsSync(c)) return c
  }
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', "Get-Process | Where-Object { $_.ProcessName -match 'DSH|dsh' } | Select-Object -First 5 -ExpandProperty Path"],
      { encoding: 'utf8', timeout: 6000, windowsHide: true },
    )
    for (const line of out.split(/\r?\n/)) {
      const t = line.trim()
      if (t && /\.exe$/i.test(t) && existsSync(t)) return t
    }
  } catch {
    /* 忽略 */
  }
  return null
}

function killTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000, stdio: 'ignore' })
    } else {
      process.kill(pid)
    }
  } catch {
    /* 进程可能已退出 */
  }
}

function runProcess(cmd: string, args: string[], cwd: string, timeoutMs = 240000): Promise<{ ok: boolean; code: number | null; output: string }> {
  return new Promise((resolve) => {
    // stdin 必须关闭：dsh plugin 会经由 pnpm 等待输入，stdin 管道不结束会一直卡住。
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let settled = false
    const finish = (result: { ok: boolean; code: number | null; output: string }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const append = (chunk: Buffer): void => {
      output += chunk.toString('utf8')
      if (output.length > 200000) output = output.slice(-200000)
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const timer = setTimeout(() => {
      killTree(child.pid)
      finish({ ok: false, code: null, output: output + '\n（命令超时）' })
    }, timeoutMs)
    child.on('error', (err) => {
      finish({ ok: false, code: null, output: output + '\n' + err.message })
    })
    child.on('close', (code) => {
      finish({ ok: code === 0, code, output })
    })
  })
}

function runDsh(cli: string, args: string[], cwd: string, timeoutMs = 240000): Promise<{ ok: boolean; code: number | null; output: string }> {
  if (cli.toLowerCase().endsWith('.ps1')) {
    return runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', cli, ...args], cwd, timeoutMs)
  }
  if (/\.(cmd|bat)$/i.test(cli)) {
    const quote = (s: string): string => (/[\s"]/u.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s)
    const line = [quote(cli), ...args.map(quote)].join(' ')
    return runProcess('cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], cwd, timeoutMs)
  }
  return runProcess(cli, args, cwd, timeoutMs)
}

function readJson(file: string): Record<string, any> | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>
  } catch {
    return null
  }
}

function packageVersion(profileDir: string, name: string): string {
  const pkg = readJson(join(profileDir, 'node_modules', name, 'package.json'))
  return typeof pkg?.version === 'string' ? pkg.version : ''
}

export class DshManager {
  settings: AppSettings
  paths: AppPaths
  private cliCache: string | null | undefined
  private exeCache: string | null | undefined

  constructor(settings: AppSettings, paths: AppPaths) {
    this.settings = settings
    this.paths = paths
  }

  update(settings: AppSettings, paths: AppPaths): void {
    this.settings = settings
    this.paths = paths
    this.cliCache = undefined
    this.exeCache = undefined
  }

  refreshDetection(): void {
    this.cliCache = undefined
    this.exeCache = undefined
  }

  cli(): string | null {
    if (this.cliCache === undefined) this.cliCache = resolveDshCli(this.settings)
    return this.cliCache
  }

  exe(): string | null {
    if (this.exeCache === undefined) this.exeCache = findDshExe(this.settings)
    return this.exeCache
  }

  profileDir(): string {
    return profileDirOf(this.settings)
  }

  patchFile(): string {
    return join(this.profileDir(), 'cordis.patch.yml')
  }

  readPatchText(): string {
    const file = this.patchFile()
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return ''
    }
  }

  status(): DshEnvStatus {
    const profileDir = this.profileDir()
    const profilePkg = readJson(join(profileDir, 'package.json'))
    const bundles: string[] = Array.isArray(profilePkg?.dsh?.profile?.bundles) ? profilePkg.dsh.profile.bundles : []
    const patchText = this.readPatchText()
    const plugins: PluginState[] = (Object.keys(PACKAGES) as PluginKey[]).map((key) => {
      const def = PACKAGES[key]
      const dir = join(profileDir, 'node_modules', def.name)
      const installed = existsSync(dir)
      return {
        key,
        id: def.name,
        name: def.label,
        installed,
        version: packageVersion(profileDir, def.name),
        bundleListed: bundles.includes(def.name),
        inserted: patchHasInsert(patchText, def.name),
        configured: patchHasConfig(patchText, def.name),
      }
    })
    const exe = this.exe()
    return {
      cli: this.cli(),
      profile: this.settings.dshProfile || 'web',
      profileDir,
      profileExists: existsSync(profileDir),
      patchFile: this.patchFile(),
      dshExe: exe,
      dshExeExists: Boolean(exe && existsSync(exe)),
      dshGui: this.paths.dshGui,
      plugins,
      pythonRequired: false,
    }
  }

  /** 写入/更新 profile cordis.patch.yml：保留注释、写前备份、插入行去重、按 id 注入工作区路径。 */
  ensureProfileConfig(): ConfigSyncResult {
    const file = this.patchFile()
    if (!existsSync(file)) return { ok: false, message: '找不到 DSH 配置补丁文件：' + file }
    const originalText = readFileSync(file, 'utf8')
    let doc: ReturnType<typeof parseDocument>
    try {
      doc = parseDocument(originalText)
    } catch (err) {
      return { ok: false, message: '解析 cordis.patch.yml 失败：' + (err instanceof Error ? err.message : String(err)) }
    }
    if (doc.errors.length > 0) {
      return { ok: false, message: '解析 cordis.patch.yml 失败：' + doc.errors[0]!.message }
    }
    if (doc.contents === null || doc.contents === undefined) doc.contents = doc.createNode([])
    if (!isSeq(doc.contents)) return { ok: false, message: 'cordis.patch.yml 顶层不是 YAML 列表，已放弃修改' }
    const seq = doc.contents
    const ids = new Set(Object.values(PACKAGES).map((p) => p.name))
    // 旧版手工 insert 与 bundle patch 会重复，移除手工 insert 行。
    for (let i = seq.items.length - 1; i >= 0; i--) {
      const item = seq.items[i]
      if (!isMap(item)) continue
      const insert = item.get('insert', true)
      if (!isSeq(insert)) continue
      insert.items = insert.items.filter((row) => {
        if (!isMap(row)) return true
        const idNode = row.get('id', true)
        const id = isScalar(idNode) ? String(idNode.value ?? '') : ''
        return !ids.has(id)
      })
      if (insert.items.length === 0) seq.delete(i)
    }
    const configs: Array<{ id: string; name: string; config: Record<string, unknown> }> = [
      { id: PACKAGES.coursemap.name, name: PACKAGES.coursemap.name, config: { outputDir: this.paths.outputDir } },
      {
        id: PACKAGES['memory-evolve'].name,
        name: PACKAGES['memory-evolve'].name,
        config: { sessionEnabled: true },
      },
      {
        id: PACKAGES['course-notes'].name,
        name: PACKAGES['course-notes'].name,
        config: {
          manualsDir: this.paths.manualsDir,
          notesDir: this.paths.notesDir,
          stateDir: this.paths.stateDir,
          deliverCwd: this.paths.workspace,
          outputDir: this.paths.outputDir,
        },
      },
      {
        id: PACKAGES['study-notes'].name,
        name: PACKAGES['study-notes'].name,
        config: { studyDir: this.paths.studyDir },
      },
    ]
    for (const cfg of configs) {
      const item = seq.items.find((it) => {
        if (!isMap(it)) return false
        const idNode = it.get('id', true)
        return isScalar(idNode) && String(idNode.value ?? '') === cfg.id
      })
      if (!item) {
        seq.add(doc.createNode(cfg))
        continue
      }
      if (!isMap(item)) continue
      const configNode = item.get('config', true)
      if (!isMap(configNode)) {
        item.set('config', doc.createNode(cfg.config))
        continue
      }
      for (const [key, value] of Object.entries(cfg.config)) {
        const existing = configNode.get(key, true)
        if (isScalar(existing) && (value === null || typeof value !== 'object')) {
          existing.value = value
        } else {
          configNode.set(key, doc.createNode(value))
        }
      }
    }
    const nextText = doc.toString()
    if (nextText === originalText) {
      return { ok: true, changed: false, message: 'DSH 插件配置已是最新（未改动 cordis.patch.yml）' }
    }
    const backup = file + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-')
    copyFileSync(file, backup)
    writeFileSync(file, nextText, 'utf8')
    return {
      ok: true,
      changed: true,
      backup,
      message: '已更新 cordis.patch.yml（coursemap 输出目录、会话编排开关、桥接插件与复习资料路径）；原文件已备份',
    }
  }

  async installMissing(
    progress?: (message: string, logs: string[]) => void,
  ): Promise<{ ok: boolean; message: string; logs: string[] }> {
    const cli = this.cli()
    if (!cli) {
      return { ok: false, message: '没找到 dsh 命令。请确认 DSH 已安装，或稍后在设置里手动填写 dsh 路径。', logs: [] }
    }
    const profileDir = this.profileDir()
    if (!existsSync(profileDir)) {
      return { ok: false, message: '找不到 DSH 配置目录：' + profileDir + '（请先启动一次 DSH Web / Desktop）', logs: [] }
    }
    const logs: string[] = []
    const profile = this.settings.dshProfile || 'web'
    const status = this.status()
    const bridgeVersion = this.pluginSourceVersion('course-notes')
    const studyVersion = this.pluginSourceVersion('study-notes')
    let changed = false
    const report = (message: string): void => {
      progress?.(message, logs.slice())
    }
    logs.push(`检测到 ${status.plugins.filter((p) => p.installed).length}/${status.plugins.length} 个插件已安装`)
    report('正在检查 DSH 插件…')
    for (const plugin of status.plugins) {
      if (plugin.installed) {
        const expectedVersion =
          plugin.key === 'course-notes'
            ? bridgeVersion
            : plugin.key === 'study-notes'
              ? studyVersion
              : ''
        const staleLocal = Boolean(expectedVersion) && plugin.version !== expectedVersion
        if (!staleLocal) {
          logs.push(`${plugin.id} 已安装（${plugin.version || '未知版本'}），跳过`)
          continue
        }
        logs.push(`${plugin.id} 需要更新（${plugin.version || '未知版本'} → ${expectedVersion}）`)
      }
      let spec = PACKAGES[plugin.key].spec
      if (plugin.key === 'course-notes' || plugin.key === 'study-notes') {
        const dir = this.pluginSourceDirFor(plugin.key)
        const sharedFile = plugin.key === 'course-notes' ? 'notes-core.mjs' : 'study-core.mjs'
        if (!dir || !existsSync(join(dir, 'shared', sharedFile))) {
          return { ok: false, message: '本地插件尚未构建（缺少 shared 或 cordis.patch.yml）。请先在仓库里执行 pnpm build:plugin。', logs }
        }
        spec = 'link:' + dir
      } else {
        spec = this.bundledInstallSpec(plugin.key) ?? spec
      }
      logs.push(`安装 ${plugin.id}：dsh plugin --profile ${profile} add ${spec}`)
      report(`正在安装 ${PACKAGES[plugin.key].label}…`)
      const result = await runDsh(cli, ['plugin', '--profile', profile, 'add', spec], profileDir)
      logs.push((result.output || '').trim().slice(-2000))
      if (!result.ok) {
        return { ok: false, message: `安装 ${plugin.id} 失败（退出码 ${result.code ?? '?'}）`, logs }
      }
      changed = true
    }
    const coursemapInstalled = this.status().plugins.some((p) => p.key === 'coursemap' && p.installed)
    if (coursemapInstalled) {
      report('正在应用 coursemap 兼容补丁…')
      const patchResults = applyCoursemapPatches(profileDir)
      logs.push('coursemap 补丁：\n' + patchSummary(patchResults))
      const failed = patchResults.filter((r) => !r.ok)
      if (failed.length > 0) {
        return { ok: false, message: `coursemap 补丁失败：${failed[0]?.error ?? ''}`, logs }
      }
    }
    report('正在写入 DSH 插件配置…')
    const cfg = this.ensureProfileConfig()
    logs.push(cfg.message)
    if (!cfg.ok) return { ok: false, message: cfg.message, logs }
    return {
      ok: true,
      message: changed ? '插件安装/更新完成。请重启 DSH 使插件生效。' : '插件已就绪，配置已写入。若刚安装或更新插件，请重启 DSH。',
      logs,
    }
  }

  async installOne(key: PluginKey): Promise<{ ok: boolean; message: string; logs: string[] }> {
    const cli = this.cli()
    if (!cli) return { ok: false, message: '没找到 dsh 命令，请先在设置里确认 DSH 路径。', logs: [] }
    const profileDir = this.profileDir()
    const profile = this.settings.dshProfile || 'web'
    let spec = PACKAGES[key].spec
    if (key === 'course-notes' || key === 'study-notes') {
      const dir = this.pluginSourceDirFor(key)
      const sharedFile = key === 'course-notes' ? 'notes-core.mjs' : 'study-core.mjs'
      if (!dir || !existsSync(join(dir, 'shared', sharedFile))) return { ok: false, message: '本地插件尚未构建（请执行 pnpm build:plugin）', logs: [] }
      spec = 'link:' + dir
    } else {
      spec = this.bundledInstallSpec(key) ?? spec
    }
    const result = await runDsh(cli, ['plugin', '--profile', profile, 'add', spec], profileDir)
    const logs = [(result.output || '').trim().slice(-2000)]
    if (!result.ok) return { ok: false, message: `安装 ${PACKAGES[key].name} 失败（退出码 ${result.code ?? '?'}）`, logs }
    let extra = ''
    if (key === 'coursemap') {
      const patchResults = applyCoursemapPatches(profileDir)
      extra = '\n' + patchSummary(patchResults)
      logs.push(extra)
      if (patchResults.some((r) => !r.ok)) return { ok: false, message: '安装成功但补丁失败', logs }
    }
    const cfg = this.ensureProfileConfig()
    logs.push(cfg.message)
    return { ok: cfg.ok, message: cfg.ok ? '安装完成，请重启 DSH 使插件生效。' : cfg.message, logs }
  }

  pluginSourceDir(): string {
    return this.paths.pluginSourceDir
  }

  pluginSourceDirFor(key: 'course-notes' | 'study-notes'): string {
    return key === 'course-notes' ? this.paths.pluginSourceDir : this.paths.studyPluginSourceDir
  }

  pluginSourceVersion(key: 'course-notes' | 'study-notes' = 'course-notes'): string {
    const dir = this.pluginSourceDirFor(key)
    if (!dir) return ''
    const pkg = readJson(join(dir, 'package.json'))
    return typeof pkg?.version === 'string' ? pkg.version : ''
  }

  /** 优先使用安装包自带的插件源码，避免首次配置时卡在 GitHub 下载。 */
  private bundledInstallSpec(key: 'coursemap' | 'memory-evolve'): string | null {
    if (key === 'coursemap') {
      const src = this.paths.coursemapSourceDir
      if (!src || !existsSync(join(src, 'package.json'))) return null
      // coursemap 安装后会被本应用原地打补丁，复制到用户目录再 link，避免改动安装包资源。
      const dest = join(this.paths.userDataDir, 'plugins', 'dsh-video-coursemap')
      mkdirSync(join(this.paths.userDataDir, 'plugins'), { recursive: true })
      cpSync(src, dest, { recursive: true, force: true })
      return 'link:' + dest
    }
    const src = this.paths.memoryEvolveSourceDir
    if (!src || !existsSync(join(src, 'package.json'))) return null
    return 'link:' + src
  }

  applyConfigOnly(): ConfigSyncResult {
    return this.ensureProfileConfig()
  }
}

export { PACKAGES }
