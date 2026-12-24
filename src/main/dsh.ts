import { execFile, execFileSync, spawn } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, extname, join, relative, isAbsolute } from 'node:path'
import type { DshPluginState as PluginState, DshEnvStatus } from '../shared/api-types'
import { hasFile, missingPluginFiles } from './plugin-files.mjs'
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { applyCoursemapPatches, patchSummary } from './patches'
import type { AppPaths, AppSettings } from './paths'

export type PluginKey = 'coursemap' | 'memory-evolve' | 'course-notes' | 'study-notes'

export type { PluginState, DshEnvStatus }

export interface PluginBackupInfo {
  key: PluginKey
  version: string
  createdAt: string
  dir: string
  packageDir: string
}

export interface ConfigSyncResult {
  ok: boolean
  message: string
  changed?: boolean
  backup?: string
  skipped?: boolean
}

const PACKAGES: Record<PluginKey, { name: string; label: string; spec?: string }> = {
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
  },
  'study-notes': {
    name: 'dsh-study-notes',
    label: '复习资料（dsh-study-notes）',
  },
}

function dshHomeRoot(): string {
  const home = process.env.DSH_HOME?.trim()
  return home ? (home.replace(/^~(?=[\\/]|$)/, homedir())) : join(homedir(), '.dsh')
}

export function desktopProfileDir(): string {
  return join(dshHomeRoot(), 'profiles', 'desktop')
}

export function desktopCommand(exe: string | null): string | null {
  if (!exe || !/\.exe$/i.test(exe)) return null
  return windowsDshEntry(join(dirname(exe), 'resources', 'runtime', 'cli', 'bin', 'dsh'))
}

export function profileDirOf(settings: AppSettings): string {
  const envDir = process.env.DSH_PROFILE_DIR
  if (envDir && existsSync(envDir)) return envDir
  return join(dshHomeRoot(), 'profiles', settings.dshProfile || 'web')
}

const windowsCliExtensions = ['.cmd', '.exe', '.ps1', '.bat']
export const missingDshCliMessage = '没找到 dsh 命令。请确认已安装 DSH，或在设置的「dsh 命令」中填写 dsh.cmd 的完整路径。'

// pnpm 同时提供 POSIX 脚本 dsh 和 Windows 入口，where.exe 可能先列出前者。
export function windowsDshEntry(candidate: string): string | null {
  const file = candidate.trim().replace(/^"(.+)"$/, '$1')
  if (!isAbsolute(file)) return null
  const ext = extname(file).toLowerCase()
  if (ext) return windowsCliExtensions.includes(ext) && hasFile(file) ? file : null
  return windowsCliExtensions.map(suffix => file + suffix).find(hasFile) ?? null
}

export function resolveDshCli(settings: AppSettings): string | null {
  const windows = process.platform === 'win32'
  for (const path of [settings.dshCli, process.env.DSH_CLI]) {
    if (!path) continue
    const cli = windows ? windowsDshEntry(path) : hasFile(path) ? path : null
    if (cli) return cli
  }
  if (!windows) return null

  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const roaming = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  const pnpmHome = process.env.PNPM_HOME || join(local, 'pnpm')
  const dirs = [pnpmHome, join(pnpmHome, 'bin'), join(local, 'pnpm', 'bin'), join(local, 'pnpm'), join(roaming, 'npm')]
  for (const dir of new Set(dirs)) {
    const cli = windowsDshEntry(join(dir, 'dsh'))
    if (cli) return cli
  }

  try {
    const out = execFileSync('where.exe', ['dsh'], { encoding: 'utf8', timeout: 4000, windowsHide: true })
    for (const line of out.split(/\r?\n/)) {
      const cli = windowsDshEntry(line)
      if (cli) return cli
    }
  } catch {
    /* where 找不到 */
  }
  return null
}

export function patchHasInsert(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^\\s*-\\s*insert:[\\s\\S]*?id:\\s*['"]?${escaped}['"]?`, 'm').test(text)
}

function configuredIds(text: string): Set<string> {
  const ids = new Set<string>()
  const doc = parseDocument(text)
  if (!doc.errors.length && isSeq(doc.contents)) {
    for (const item of doc.contents.items) {
      if (isMap(item) && isMap(item.get('config', true))) ids.add(String(item.get('id')))
    }
  }
  return ids
}

export function patchHasConfig(text: string, id: string): boolean {
  return configuredIds(text).has(id)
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

type ProcessResult = { ok: boolean; code: number | null; output: string; reason?: string }

function runProcess(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 240000,
  verbatim = false,
): Promise<ProcessResult> {
  return new Promise<ProcessResult>((resolve) => {
    // stdin 必须关闭：dsh plugin 会经由 pnpm 等待输入，stdin 管道不结束会一直卡住。
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      shell: false,
      windowsVerbatimArguments: verbatim,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let settled = false
    const finish = (result: ProcessResult): void => {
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
      finish({ ok: false, code: null, reason: 'ETIMEDOUT', output: output + '\n（命令超时）' })
    }, timeoutMs)
    child.on('error', (err: NodeJS.ErrnoException) => {
      finish({ ok: false, code: null, reason: err.code, output: output + '\n' + err.message })
    })
    child.on('close', (code) => {
      finish({ ok: code === 0, code, output })
    })
  }).catch((err: NodeJS.ErrnoException) => ({ ok: false, code: null, reason: err.code, output: err.message }))
}

function runDsh(cli: string, args: string[], cwd: string, timeoutMs = 240000): Promise<ProcessResult> {
  if (cli.toLowerCase().endsWith('.ps1')) {
    return runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', cli, ...args], cwd, timeoutMs)
  }
  if (/\.(cmd|bat)$/i.test(cli)) {
    const quote = (s: string): string => (/[\s"]/u.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s)
    const line = [quote(cli), ...args.map(quote)].join(' ')
    // cmd.exe /s /c 需要外层引号；Node 默认还会再转义参数里的引号，必须按原样传入。
    return runProcess('cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], cwd, timeoutMs, true)
  }
  return runProcess(cli, args, cwd, timeoutMs)
}

function commandFailure(action: string, result: ProcessResult): string {
  if (result.reason === 'ETIMEDOUT') return action + '超时，请检查 DSH 是否能正常运行。'
  if (result.code !== null) return `${action}失败（退出码 ${result.code}），请查看详情。`
  const reason = result.reason === 'ENOENT' ? '找不到命令或工作目录'
    : ['EPERM', 'EACCES'].includes(result.reason ?? '') ? '没有执行权限' : '进程无法启动或已中断'
  return `${action}失败，${reason}。请检查设置中的 dsh 命令和配置目录。`
}

async function checkCli(cli: string, cwd: string, logs: string[]) {
  const result = await runDsh(cli, ['--version'], cwd, 15000)
  logs.push(`检查 DSH 命令 ${cli} --version\n${result.output.trim().slice(-1000)}`)
  if (result.ok) return null
  return { ok: false, message: commandFailure('检查 DSH 命令', result), logs }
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

export function comparePluginVersions(left: string, right: string): number | null {
  const parse = (value: string): { core: number[]; pre: string } | null => {
    const match = /^v?(\d+(?:\.\d+)*)(?:[-+](.*))?$/i.exec(value.trim())
    if (!match) return null
    return {
      core: match[1]!.split('.').map((part) => Number(part)),
      pre: match[2] ?? '',
    }
  }
  const a = parse(left)
  const b = parse(right)
  if (!a || !b) return null
  const length = Math.max(a.core.length, b.core.length)
  for (let index = 0; index < length; index += 1) {
    const leftPart = a.core[index] ?? 0
    const rightPart = b.core[index] ?? 0
    if (leftPart !== rightPart) return leftPart > rightPart ? 1 : -1
  }
  if (a.pre === b.pre) return 0
  if (!a.pre) return 1
  if (!b.pre) return -1
  return a.pre > b.pre ? 1 : -1
}

export function shouldUpdatePlugin(available: string, installed: string): boolean {
  if (!available || !installed) return false
  const compared = comparePluginVersions(available, installed)
  if (compared !== null) return compared > 0
  return available !== installed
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
    if (this.cliCache === undefined) {
      this.cliCache = this.environmentMode() === 'desktop'
        ? desktopCommand(this.exe())
        : this.environmentMode() === 'choose' ? null : resolveDshCli(this.settings)
    }
    return this.cliCache
  }

  exe(): string | null {
    if (this.exeCache === undefined) this.exeCache = findDshExe(this.settings)
    return this.exeCache
  }

  profileDir(): string {
    return this.environmentMode() === 'desktop' ? desktopProfileDir() : profileDirOf(this.settings)
  }

  environmentMode(): DshEnvStatus['mode'] {
    if (this.settings.dshMode === 'desktop') return 'desktop'
    if (this.settings.dshMode === 'web') return 'web'
    const desktop = Boolean(this.exe())
    const desktopProfile = existsSync(desktopProfileDir())
    const webProfile = existsSync(profileDirOf({ ...this.settings, dshMode: 'web' }))
    if (desktop && desktopProfile && webProfile) return 'choose'
    if (desktop && !webProfile) return 'desktop'
    return desktop && desktopProfile ? 'desktop' : 'web'
  }

  environmentIssue(): string {
    const mode = this.environmentMode()
    if (mode === 'choose') return '同时检测到 Desktop 和 Web，请在设置中选择目标环境。'
    if (mode === 'desktop') {
      if (!this.exe()) return '未找到 DSH Desktop，请在设置中填写桌面程序路径。'
      if (!this.cli()) return '未找到 Desktop 内置 dsh.cmd，请核对桌面程序位置。'
      if (!existsSync(desktopProfileDir())) return '请先启动 Desktop 完成初始化，再完全退出并重新检测。'
    }
    return ''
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
    const configured = configuredIds(patchText)
    const plugins: PluginState[] = (Object.keys(PACKAGES) as PluginKey[]).map((key) => {
      const def = PACKAGES[key]
      const dir = join(profileDir, 'node_modules', def.name)
      const installed = existsSync(dir)
      const version = packageVersion(profileDir, def.name)
      const sourceDir = this.pluginSourceDirFor(key)
      const actualDir = this.installedPluginDir(key)
      const tempPath = actualDir ? relative(tmpdir(), actualDir) : ''
      const temporaryLink = Boolean(tempPath && !isAbsolute(tempPath) && !tempPath.startsWith('..') &&
        /(?:^|[\\/])resources[\\/]dsh-plugins[\\/]/i.test(tempPath))
      const availableVersion = this.pluginAvailableVersion(key)
      const backups = installed ? this.listPluginBackups(key) : []
      const previous = backups.find((backup) => backup.version !== version && backup.version !== '')
      return {
        sourceDir,
        missingFiles: missingPluginFiles(sourceDir, def.name),
        installedMissing: installed ? missingPluginFiles(dir, def.name) : [],
        temporaryLink,
        key,
        id: def.name,
        name: def.label,
        installed,
        version,
        availableVersion,
        updateAvailable: installed && this.shouldUpdatePlugin(availableVersion, version),
        rollbackVersion: previous?.version ?? null,
        bundleListed: bundles.includes(def.name),
        inserted: patchHasInsert(patchText, def.name),
        configured: configured.has(def.name),
      }
    })
    const exe = this.exe()
    const mode = this.environmentMode()
    return {
      mode,
      issue: this.environmentIssue(),
      desktopRunning: Boolean(exe),
      build: this.paths.build,
      pdfWorkerMissing: Boolean(this.paths.pdfWorkerPath && !hasFile(this.paths.pdfWorkerPath)),
      cli: this.cli(),
      profile: mode === 'desktop' ? 'desktop' : this.settings.dshProfile || 'web',
      profileDir,
      profileExists: mode === 'desktop'
        ? existsSync(join(profileDir, 'package.json'))
        : existsSync(profileDir),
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
          profileDir: this.profileDir(),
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
      return { ok: false, message: missingDshCliMessage, logs: [] }
    }
    const profileDir = this.profileDir()
    if (!existsSync(profileDir)) {
      return { ok: false, message: '找不到 DSH 配置目录：' + profileDir + '（请先启动一次 DSH Web / Desktop）', logs: [] }
    }
    const logs: string[] = []
    const profile = this.environmentMode() === 'desktop' ? 'desktop' : this.settings.dshProfile || 'web'
    const status = this.status()
    let changed = false
    const report = (message: string): void => {
      progress?.(message, logs.slice())
    }
    logs.push(`检测到 ${status.plugins.filter((p) => p.installed).length}/${status.plugins.length} 个插件已安装`)
    logs.push(...this.resourceLogs(status))
    report('正在检查 DSH 插件…')
    if (status.plugins.every((p) => p.missingFiles.includes('package.json'))) {
      return { ok: false, message: '未找到完整的内置插件目录 dsh-plugins。' + this.recoveryHint(), logs }
    }
    const failures: string[] = []
    for (const plugin of status.plugins) {
      const repair = plugin.installedMissing.length > 0 || plugin.temporaryLink
      if (plugin.missingFiles.length && !PACKAGES[plugin.key].spec) {
        failures.push(this.incompleteMessage(plugin.key, plugin.missingFiles))
        if (plugin.installed) logs.push(`${plugin.id} 内置版本不可用，保留现有版本`)
        continue
      }
      if (plugin.installed && !plugin.updateAvailable && !repair) {
        logs.push(`${plugin.id} 已安装（${plugin.version || '未知版本'}），跳过`)
        continue
      }
      if (repair && comparePluginVersions(plugin.version, plugin.availableVersion) === 1) {
        failures.push(`${plugin.id} 比内置版本新，请在设置中确认是否重装内置版本。`)
        continue
      }
      if (!changed) {
        report('正在验证 DSH 命令…')
        const failure = await checkCli(cli, profileDir, logs)
        if (failure) return failure
      }
      if (plugin.installed) {
        const saved = this.backupInstalledPlugin(plugin.key)
        if (!saved.ok) return { ok: false, message: '更新前备份失败，已取消更新：' + saved.message, logs }
        if (saved.backup) logs.push(`已备份 ${plugin.id} 当前版本 ${saved.backup.version || '未知版本'}`)
      }
      const prepared = this.prepareInstallSpec(plugin.key)
      if (!prepared.ok) return { ok: false, message: prepared.message, logs }
      logs.push(`安装 ${plugin.id}：dsh plugin --profile ${profile} add ${prepared.spec}`)
      report(`正在安装 ${PACKAGES[plugin.key].label}…`)
      const result = await runDsh(cli, ['plugin', '--profile', profile, 'add', prepared.spec], profileDir)
      logs.push((result.output || '').trim().slice(-2000))
      if (!result.ok) {
        return { ok: false, message: commandFailure('安装 ' + plugin.id, result), logs }
      }
      changed = true
    }
    const after = this.status()
    const coursemapInstalled = after.plugins.some((p) => p.key === 'coursemap' && p.installed && !p.installedMissing.length)
    if (coursemapInstalled) {
      report('正在应用 coursemap 兼容补丁…')
      const patchResults = applyCoursemapPatches(profileDir)
      logs.push('coursemap 补丁：\n' + patchSummary(patchResults))
      if (patchResults.some((result) => result.applied)) changed = true
      const failed = patchResults.filter((r) => !r.ok)
      if (failed.length > 0) {
        return { ok: false, message: `coursemap 补丁失败：${failed[0]?.error ?? ''}`, logs }
      }
    }
    report('正在写入 DSH 插件配置…')
    const cfg = this.ensureProfileConfig()
    logs.push(cfg.message)
    if (!cfg.ok) return { ok: false, message: cfg.message, logs }
    if (after.pdfWorkerMissing) failures.push(this.pdfWarning())
    if (failures.length) {
      logs.push(...failures)
      return { ok: false, message: failures[0] + (failures.length > 1 ? ' 其他问题见详情。' : ''), logs }
    }
    const incomplete = after.plugins.find((p) => !p.installed || p.installedMissing.length || p.temporaryLink)
    if (incomplete) return { ok: false, message: `${incomplete.name} 链接未生效，请重新检查。`, logs }
    return {
      ok: true,
      message: changed ? '插件安装/更新完成。请重启 DSH 使插件生效。' : '插件已就绪，配置已写入。若刚安装或更新插件，请重启 DSH。',
      logs,
    }
  }

  async installOne(key: PluginKey): Promise<{ ok: boolean; message: string; logs: string[] }> {
    const cli = this.cli()
    if (!cli) return { ok: false, message: missingDshCliMessage, logs: [] }
    const profileDir = this.profileDir()
    const profile = this.environmentMode() === 'desktop' ? 'desktop' : this.settings.dshProfile || 'web'
    const logs: string[] = []
    const status = this.status()
    logs.push(...this.resourceLogs(status))
    const current = status.plugins.find((plugin) => plugin.key === key)
    if (current?.missingFiles.length && !PACKAGES[key].spec) {
      return { ok: false, message: this.incompleteMessage(key, current.missingFiles), logs }
    }
    const failure = await checkCli(cli, profileDir, logs)
    if (failure) return failure
    if (current?.installed) {
      const saved = this.backupInstalledPlugin(key)
      if (!saved.ok) return { ok: false, message: '更新前备份失败，已取消安装：' + saved.message, logs }
      if (saved.backup) logs.push(`已备份 ${PACKAGES[key].name} 当前版本 ${saved.backup.version || '未知版本'}`)
    }
    const prepared = this.prepareInstallSpec(key)
    if (!prepared.ok) return { ok: false, message: prepared.message, logs }
    logs.push(`安装 ${PACKAGES[key].name}：dsh plugin --profile ${profile} add ${prepared.spec}`)
    const result = await runDsh(cli, ['plugin', '--profile', profile, 'add', prepared.spec], profileDir)
    logs.push((result.output || '').trim().slice(-2000))
    if (!result.ok) return { ok: false, message: commandFailure('安装 ' + PACKAGES[key].name, result), logs }
    const installed = this.status().plugins.find((p) => p.key === key)
    if (!installed?.installed || installed.installedMissing.length || installed.temporaryLink) {
      return { ok: false, message: `${PACKAGES[key].label} 链接未生效，请重新检查。`, logs }
    }
    let extra = ''
    if (key === 'coursemap') {
      const patchResults = applyCoursemapPatches(profileDir)
      extra = '\n' + patchSummary(patchResults)
      logs.push(extra)
      if (patchResults.some((r) => !r.ok)) return { ok: false, message: '安装成功但补丁失败', logs }
    }
    const cfg = this.ensureProfileConfig()
    logs.push(cfg.message)
    if (cfg.ok && status.pdfWorkerMissing) return { ok: false, message: this.pdfWarning(), logs }
    return { ok: cfg.ok, message: cfg.ok ? '安装完成，请重启 DSH 使插件生效。' : cfg.message, logs }
  }

  async rollbackPlugin(key: PluginKey): Promise<{ ok: boolean; message: string; logs: string[] }> {
    const cli = this.cli()
    if (!cli) return { ok: false, message: missingDshCliMessage, logs: [] }
    const profileDir = this.profileDir()
    if (!existsSync(profileDir)) return { ok: false, message: '找不到 DSH 配置目录：' + profileDir, logs: [] }
    const profile = this.environmentMode() === 'desktop' ? 'desktop' : this.settings.dshProfile || 'web'
    const logs: string[] = []
    const current = this.status().plugins.find((plugin) => plugin.key === key)
    const backups = this.listPluginBackups(key)
    const target = backups.find((backup) => backup.version !== (current?.version ?? '')) ?? backups[0]
    if (!target) {
      return { ok: false, message: '还没有可回滚的旧版本备份。请先在设置里执行一次更新或重装。', logs }
    }
    if (!existsSync(join(target.packageDir, 'package.json'))) {
      return { ok: false, message: '回滚备份不完整（找不到 package.json）', logs }
    }
    const failure = await checkCli(cli, profileDir, logs)
    if (failure) return failure
    if (current?.installed) {
      const saved = this.backupInstalledPlugin(key)
      if (!saved.ok) return { ok: false, message: '回滚前备份当前版本失败：' + saved.message, logs }
    }
    let spec: string
    if (key === 'coursemap') {
      const dest = join(this.paths.userDataDir, 'plugins', 'dsh-video-coursemap')
      try {
        mkdirSync(dirname(dest), { recursive: true })
        rmSync(dest, { recursive: true, force: true })
        cpSync(target.packageDir, dest, { recursive: true, force: true })
      } catch (error) {
        return { ok: false, message: '准备回滚版本失败：' + (error instanceof Error ? error.message : String(error)), logs }
      }
      spec = 'link:' + dest
    } else {
      spec = 'link:' + target.packageDir
    }
    logs.push(`回滚 ${PACKAGES[key].name} 到 ${target.version || '未知版本'}：dsh plugin --profile ${profile} add ${spec}`)
    const result = await runDsh(cli, ['plugin', '--profile', profile, 'add', spec], profileDir)
    logs.push((result.output || '').trim().slice(-2000))
    if (!result.ok) return { ok: false, message: commandFailure('回滚 ' + PACKAGES[key].name, result), logs }
    if (key === 'coursemap') {
      const patchResults = applyCoursemapPatches(profileDir)
      logs.push(patchSummary(patchResults))
      if (patchResults.some((entry) => !entry.ok)) return { ok: false, message: '回滚成功但 coursemap 补丁失败', logs }
    }
    const cfg = this.ensureProfileConfig()
    logs.push(cfg.message)
    return {
      ok: cfg.ok,
      message: cfg.ok ? `已回滚 ${PACKAGES[key].name} 到 ${target.version || '未知版本'}，请重启 DSH 使插件生效。` : cfg.message,
      logs,
    }
  }

  pluginSourceDir(): string {
    return this.paths.pluginSourceDir
  }

  pluginSourceDirFor(key: PluginKey): string {
    if (key === 'coursemap') return this.paths.coursemapSourceDir
    if (key === 'memory-evolve') return this.paths.memoryEvolveSourceDir
    return key === 'course-notes' ? this.paths.pluginSourceDir : this.paths.studyPluginSourceDir
  }

  pluginSourceVersion(key: PluginKey = 'course-notes'): string {
    const dir = this.pluginSourceDirFor(key)
    if (!dir) return ''
    const pkg = readJson(join(dir, 'package.json'))
    return typeof pkg?.version === 'string' ? pkg.version : ''
  }

  pluginAvailableVersion(key: PluginKey): string {
    return this.pluginSourceVersion(key)
  }

  private shouldUpdatePlugin(available: string, installed: string): boolean {
    return shouldUpdatePlugin(available, installed)
  }

  private resourceLogs(status: DshEnvStatus): string[] {
    return [
      `课程助手 ${status.build?.version ?? '-'} · ${status.build?.mode ?? '开发版'}`,
      ...status.plugins.map((p) => [
        p.id, `已装 ${p.version || '-'} / 内置 ${p.availableVersion || '-'}`, p.sourceDir || '无资源目录',
        p.missingFiles.length ? '内置缺失或无效 ' + p.missingFiles.join(', ') : '',
        p.installedMissing.length ? '已安装副本缺失 ' + p.installedMissing.join(', ') : '',
        p.temporaryLink ? '临时目录链接' : '',
      ].filter(Boolean).join(' · ')),
      ...(status.pdfWorkerMissing ? ['PDF 解析文件缺失 ' + this.paths.pdfWorkerPath] : []),
    ]
  }

  private recoveryHint(): string {
    if (!this.paths.build || this.paths.build.mode === '开发版') return '请在仓库执行 pnpm build:plugin 后重新检查。'
    return this.paths.build.mode === '便携版'
      ? '请下载完整便携版或使用安装版。已有笔记会保留。'
      : '请重新安装完整版本。已有笔记会保留。'
  }

  private pdfWarning(): string {
    return '缺少 pdf.worker.mjs，PDF 解析可能失败，其他格式仍可使用。' + this.recoveryHint()
  }

  private incompleteMessage(key: PluginKey, files: string[]): string {
    return `${PACKAGES[key].label.split('（')[0]}插件文件不完整（${files[0]}）。${this.recoveryHint()}`
  }

  private prepareInstallSpec(key: PluginKey): { ok: true; spec: string } | { ok: false; message: string } {
    const src = this.pluginSourceDirFor(key)
    const id = PACKAGES[key].name
    const missing = missingPluginFiles(src, id)
    if (missing.length) {
      const fallback = PACKAGES[key].spec
      return fallback ? { ok: true, spec: fallback } : { ok: false, message: this.incompleteMessage(key, missing) }
    }
    if (key !== 'coursemap' && (!this.paths.build || this.paths.build.mode === '开发版')) {
      return { ok: true, spec: 'link:' + src }
    }
    // 新副本校验通过前不动当前链接。便携版退出后资源目录会消失。
    const root = join(this.paths.userDataDir, 'plugins')
    try {
      mkdirSync(root, { recursive: true })
      const dest = join(mkdtempSync(join(root, id + '-')), id)
      cpSync(src, dest, { recursive: true, dereference: true })
      const invalid = missingPluginFiles(dest, id)
      if (invalid.length) return { ok: false, message: `${id} 复制后校验失败（${invalid.join(', ')}）` }
      return { ok: true, spec: 'link:' + dest }
    } catch (error) {
      return { ok: false, message: `无法保存 ${id}，请检查磁盘空间和目录权限。${error instanceof Error ? error.message : ''}` }
    }
  }

  private pluginBackupRoot(): string {
    return join(this.paths.userDataDir, 'plugin-backups')
  }

  private installedPluginDir(key: PluginKey): string | null {
    const linkPath = join(this.profileDir(), 'node_modules', PACKAGES[key].name)
    if (!existsSync(linkPath)) return null
    try {
      return realpathSync(linkPath)
    } catch {
      return linkPath
    }
  }

  listPluginBackups(key: PluginKey): PluginBackupInfo[] {
    const root = join(this.pluginBackupRoot(), key)
    let names: string[] = []
    try {
      names = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      return []
    }
    const backups: PluginBackupInfo[] = []
    for (const name of names) {
      const dir = join(root, name)
      const meta = readJson(join(dir, 'meta.json'))
      const packageDir = join(dir, 'package')
      if (!meta || typeof meta.version !== 'string' || !existsSync(join(packageDir, 'package.json'))) continue
      backups.push({
        key,
        version: meta.version,
        createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : name,
        dir,
        packageDir,
      })
    }
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.dir.localeCompare(a.dir))
    return backups
  }

  backupInstalledPlugin(
    key: PluginKey,
  ): { ok: true; backup: PluginBackupInfo | null } | { ok: false; message: string } {
    const installedDir = this.installedPluginDir(key)
    if (!installedDir) return { ok: true, backup: null }
    const installedPkg = readJson(join(installedDir, 'package.json'))
    const version = typeof installedPkg?.version === 'string' ? installedPkg.version : ''
    const existing = this.listPluginBackups(key).find((backup) => backup.version === version && version !== '')
    if (existing) return { ok: true, backup: existing }
    const root = join(this.pluginBackupRoot(), key)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = `${stamp}-${Math.random().toString(36).slice(2, 6)}`
    const dir = join(root, name)
    const packageDir = join(dir, 'package')
    try {
      mkdirSync(dir, { recursive: true })
      cpSync(installedDir, packageDir, { recursive: true, dereference: true })
      const createdAt = new Date().toISOString()
      writeFileSync(
        join(dir, 'meta.json'),
        JSON.stringify({ key, id: PACKAGES[key].name, version, createdAt }, null, 2) + '\n',
        'utf8',
      )
      const backup: PluginBackupInfo = { key, version, createdAt, dir, packageDir }
      this.prunePluginBackups(key)
      return { ok: true, backup }
    } catch (error) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        /* 忽略清理失败 */
      }
      return { ok: false, message: '备份已安装插件失败：' + (error instanceof Error ? error.message : String(error)) }
    }
  }

  private prunePluginBackups(key: PluginKey, keep = 3): void {
    const backups = this.listPluginBackups(key)
    if (backups.length <= keep) return
    const currentDir = this.installedPluginDir(key)
    for (const backup of backups.slice(keep)) {
      if (currentDir && backup.packageDir === currentDir) continue
      try {
        rmSync(backup.dir, { recursive: true, force: true })
      } catch {
        /* 忽略清理失败 */
      }
    }
  }

  applyConfigOnly(): ConfigSyncResult {
    return this.ensureProfileConfig()
  }
}

export { PACKAGES }
