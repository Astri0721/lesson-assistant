import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { Zip, ZipDeflate, strToU8, unzipSync, type UnzipFileInfo } from 'fflate'
import type { AppPaths } from './paths'

export const BACKUP_FORMAT = 'lesson-assistant-backup'
export const BACKUP_VERSION = 1

export type BackupScope = 'output' | 'notes' | 'study'

export interface BackupCount {
  files: number
  bytes: number
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  createdAt: string
  appVersion: string
  counts: Record<BackupScope, BackupCount>
  totalFiles: number
  totalBytes: number
}

export interface BackupRestoreOutcome {
  manifest: BackupManifest
  safetyBackup: string | null
}

interface BackupEntry {
  archivePath: string
  sourcePath: string
  scope: BackupScope
}

type ScopeRoots = Pick<AppPaths, 'outputDir' | 'notesDir' | 'studyDir'>

const SCOPE_LABELS: Record<BackupScope, string> = {
  output: '知识地图',
  notes: '笔记中心',
  study: '复习资料',
}

const SCOPE_KEYS: readonly BackupScope[] = ['output', 'notes', 'study']

export function backupScopeLabel(scope: BackupScope): string {
  return SCOPE_LABELS[scope]
}

function emptyCounts(): Record<BackupScope, BackupCount> {
  return {
    output: { files: 0, bytes: 0 },
    notes: { files: 0, bytes: 0 },
    study: { files: 0, bytes: 0 },
  }
}

function rootsFor(paths: ScopeRoots): Record<BackupScope, string> {
  return {
    output: paths.outputDir,
    notes: paths.notesDir,
    study: paths.studyDir,
  }
}

function shouldSkipPath(scope: BackupScope, relativePath: string, isDirectory: boolean): boolean {
  if (scope === 'output') {
    // 知识地图里的 .state 是运行态（轮询日志、状态快照等），只保留用户需要的 .state/manuals 手册源文件。
    if (relativePath === '.state') return false
    if (relativePath.startsWith('.state/')) {
      return !(relativePath === '.state/manuals' || relativePath.startsWith('.state/manuals/'))
    }
  }
  if (scope === 'study') {
    if (relativePath === 'jobs' || relativePath.startsWith('jobs/')) return true
    if (!isDirectory && (relativePath === 'plugin-state.json' || relativePath === 'plugin.log')) return true
  }
  return false
}

function walkScope(scope: BackupScope, root: string): { entries: BackupEntry[]; count: BackupCount } {
  const entries: BackupEntry[] = []
  const count: BackupCount = { files: 0, bytes: 0 }
  if (!existsSync(root)) return { entries, count }

  const visit = (dir: string, relativeDir: string): void => {
    let children: Array<{
      name: string
      isDirectory: () => boolean
      isFile: () => boolean
      isSymbolicLink: () => boolean
    }>
    try {
      children = readdirSync(dir, { withFileTypes: true }).map((child) => ({
        name: String(child.name),
        isDirectory: () => child.isDirectory(),
        isFile: () => child.isFile(),
        isSymbolicLink: () => child.isSymbolicLink(),
      }))
    } catch {
      return
    }
    // 稳定排序让每次备份的条目顺序尽量一致。
    children.sort((a, b) => a.name.localeCompare(b.name))
    for (const child of children) {
      const relativePath = relativeDir ? `${relativeDir}/${child.name}` : child.name
      const absolutePath = join(dir, child.name)
      if (child.isSymbolicLink()) continue
      if (child.isDirectory()) {
        if (shouldSkipPath(scope, relativePath, true)) continue
        visit(absolutePath, relativePath)
        continue
      }
      if (!child.isFile()) continue
      if (shouldSkipPath(scope, relativePath, false)) continue
      let bytes = 0
      try {
        bytes = lstatSync(absolutePath).size
      } catch {
        continue
      }
      entries.push({
        archivePath: `data/${scope}/${relativePath}`,
        sourcePath: absolutePath,
        scope,
      })
      count.files += 1
      count.bytes += bytes
    }
  }

  visit(root, '')
  return { entries, count }
}

function collectEntries(paths: ScopeRoots): { entries: BackupEntry[]; counts: Record<BackupScope, BackupCount> } {
  const roots = rootsFor(paths)
  const entries: BackupEntry[] = []
  const counts = emptyCounts()
  for (const scope of SCOPE_KEYS) {
    const walked = walkScope(scope, roots[scope])
    counts[scope] = walked.count
    entries.push(...walked.entries)
  }
  return { entries, counts }
}

export function createWorkspaceBackup(paths: ScopeRoots, zipPath: string, appVersion: string): BackupManifest {
  const { entries, counts } = collectEntries(paths)
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    appVersion,
    counts,
    totalFiles: counts.output.files + counts.notes.files + counts.study.files,
    totalBytes: counts.output.bytes + counts.notes.bytes + counts.study.bytes,
  }

  mkdirSync(dirname(zipPath), { recursive: true })
  const tempPath = `${zipPath}.${process.pid}.${Date.now()}.tmp`
  const fd = openSync(tempPath, 'w')
  let failure: Error | null = null

  try {
    const zip = new Zip((error, chunk) => {
      if (error) {
        failure ??= error instanceof Error ? error : new Error(String(error))
        return
      }
      if (failure) return
      try {
        writeSync(fd, chunk)
      } catch (writeError) {
        failure ??= writeError instanceof Error ? writeError : new Error(String(writeError))
      }
    })

    const addBuffer = (name: string, content: Uint8Array): void => {
      const file = new ZipDeflate(name, { level: 6 })
      zip.add(file)
      file.push(content, true)
    }

    const addFile = (name: string, sourcePath: string): void => {
      const file = new ZipDeflate(name, { level: 6 })
      zip.add(file)
      const input = openSync(sourcePath, 'r')
      try {
        const buffer = Buffer.allocUnsafe(1024 * 1024)
        for (;;) {
          const read = readSync(input, buffer, 0, buffer.length, null)
          if (read <= 0) break
          file.push(new Uint8Array(Buffer.from(buffer.subarray(0, read))), false)
        }
        file.push(new Uint8Array(0), true)
      } finally {
        closeSync(input)
      }
    }

    addBuffer('manifest.json', strToU8(JSON.stringify(manifest, null, 2) + '\n'))
    for (const entry of entries) addFile(entry.archivePath, entry.sourcePath)
    zip.end()
  } catch (error) {
    failure ??= error as Error
  } finally {
    closeSync(fd)
  }

  if (failure) {
    try {
      rmSync(tempPath, { force: true })
    } catch {
      /* 忽略清理失败 */
    }
    throw new Error('写入备份文件失败：' + (failure.message ?? String(failure)))
  }

  try {
    rmSync(zipPath, { force: true })
    renameSync(tempPath, zipPath)
  } catch {
    // Windows 上若目标文件被占用，退而尝试直接覆盖写入。
    try {
      writeFileSync(zipPath, readFileSync(tempPath))
      rmSync(tempPath, { force: true })
    } catch (error) {
      try {
        rmSync(tempPath, { force: true })
      } catch {
        /* 忽略 */
      }
      throw new Error('保存备份文件失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }
  return manifest
}

function validateManifest(raw: unknown): BackupManifest {
  if (!raw || typeof raw !== 'object') throw new Error('备份清单格式不正确')
  const record = raw as Record<string, unknown>
  if (record.format !== BACKUP_FORMAT) throw new Error('这不是课程助手生成的备份文件')
  if (record.version !== BACKUP_VERSION) throw new Error('备份文件版本不受支持')
  const counts = record.counts as Record<string, unknown> | undefined
  if (!counts || typeof counts !== 'object') throw new Error('备份清单缺少内容统计')
  for (const scope of SCOPE_KEYS) {
    const count = counts[scope] as Record<string, unknown> | undefined
    if (!count || typeof count !== 'object' || typeof count.files !== 'number' || typeof count.bytes !== 'number') {
      throw new Error('备份清单内容统计不完整')
    }
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date(0).toISOString(),
    appVersion: typeof record.appVersion === 'string' ? record.appVersion : '',
    counts: counts as Record<BackupScope, BackupCount>,
    totalFiles: typeof record.totalFiles === 'number' ? record.totalFiles : 0,
    totalBytes: typeof record.totalBytes === 'number' ? record.totalBytes : 0,
  }
}

function parseManifestFromZip(raw: Uint8Array): BackupManifest {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(raw, {
      filter: (file: UnzipFileInfo) => file.name === 'manifest.json',
    })
  } catch (error) {
    throw new Error('备份文件已损坏或不是有效的 zip 文件：' + (error instanceof Error ? error.message : String(error)))
  }
  const manifestFile = files['manifest.json']
  if (!manifestFile) throw new Error('这是不是一个课程助手的备份文件？（缺少 manifest.json）')
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(manifestFile).toString('utf8'))
  } catch {
    throw new Error('备份清单 manifest.json 不是有效的 JSON')
  }
  return validateManifest(parsed)
}

export function inspectWorkspaceBackup(zipPath: string): { manifest: BackupManifest } {
  let raw: Buffer
  try {
    raw = readFileSync(zipPath)
  } catch (error) {
    throw new Error('无法读取备份文件：' + (error instanceof Error ? error.message : String(error)))
  }
  return { manifest: parseManifestFromZip(new Uint8Array(raw)) }
}

interface RestoreEntry {
  scope: BackupScope
  relativePath: string
  content: Uint8Array
}

function parseArchiveEntries(raw: Uint8Array): RestoreEntry[] {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(raw, {
      filter: (file: UnzipFileInfo) => file.name.startsWith('data/') && !file.name.endsWith('/'),
    })
  } catch (error) {
    throw new Error('解压备份失败：' + (error instanceof Error ? error.message : String(error)))
  }
  const result: RestoreEntry[] = []
  for (const [name, content] of Object.entries(files)) {
    if (name.includes('\\')) throw new Error('备份文件包含非法路径')
    const parts = name.split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..')) throw new Error('备份文件包含非法路径')
    if (parts[0] !== 'data') continue
    const scope = parts[1] as BackupScope
    if (!SCOPE_KEYS.includes(scope)) throw new Error('备份文件包含未知的数据目录：' + parts[1])
    const relativeParts = parts.slice(2)
    if (relativeParts.length === 0) continue
    result.push({ scope, relativePath: relativeParts.join('/'), content })
  }
  return result
}

function uniqueSuffix(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function restoreWorkspaceBackup(
  paths: ScopeRoots & Pick<AppPaths, 'workspace' | 'userDataDir'>,
  zipPath: string,
  appVersion: string,
): BackupRestoreOutcome {
  let raw: Buffer
  try {
    raw = readFileSync(zipPath)
  } catch (error) {
    throw new Error('无法读取备份文件：' + (error instanceof Error ? error.message : String(error)))
  }
  const bytes = new Uint8Array(raw)
  const manifest = parseManifestFromZip(bytes)
  const entries = parseArchiveEntries(bytes)

  const suffix = uniqueSuffix()
  mkdirSync(paths.workspace, { recursive: true })
  const stagingRoot = join(paths.workspace, `.restore-${suffix}`)
  const roots = rootsFor(paths)
  const stagingRoots: Record<BackupScope, string> = {
    output: join(stagingRoot, 'output'),
    notes: join(stagingRoot, 'notes'),
    study: join(stagingRoot, 'study'),
  }

  let safetyBackup: string | null = null
  const swapped: Array<{ target: string; old: string | null }> = []
  try {
    for (const scope of SCOPE_KEYS) mkdirSync(stagingRoots[scope], { recursive: true })

    for (const entry of entries) {
      const scopeStageRoot = resolve(stagingRoots[entry.scope])
      const destination = resolve(join(scopeStageRoot, ...entry.relativePath.split('/')))
      if (destination !== scopeStageRoot && !destination.startsWith(scopeStageRoot + sep)) {
        throw new Error('备份文件包含非法路径')
      }
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(destination, entry.content)
    }

    const current = collectEntries(paths)
    if (current.entries.length > 0) {
      const safetyDir = join(paths.userDataDir, 'backups')
      mkdirSync(safetyDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const safetyPath = join(safetyDir, `pre-restore-${stamp}.zip`)
      createWorkspaceBackup(paths, safetyPath, appVersion)
      safetyBackup = safetyPath
    }

    for (const scope of SCOPE_KEYS) {
      const target = roots[scope]
      mkdirSync(dirname(target), { recursive: true })
      let old: string | null = null
      if (existsSync(target)) {
        old = `${target}.restore-old-${suffix}`
        renameSync(target, old)
      }
      try {
        renameSync(stagingRoots[scope], target)
      } catch (error) {
        if (old && existsSync(old)) {
          try {
            renameSync(old, target)
          } catch {
            /* 尽力回滚 */
          }
        }
        throw error
      }
      swapped.push({ target, old })
    }

    for (const row of swapped) {
      if (row.old) {
        try {
          rmSync(row.old, { recursive: true, force: true })
        } catch {
          /* 旧目录清理失败不影响恢复结果，用户可稍后手动删除 */
        }
      }
    }
    return { manifest, safetyBackup }
  } catch (error) {
    for (const row of swapped.reverse()) {
      try {
        if (existsSync(row.target)) rmSync(row.target, { recursive: true, force: true })
        if (row.old && existsSync(row.old)) renameSync(row.old, row.target)
      } catch {
        /* 尽力回滚 */
      }
    }
    throw new Error('恢复备份失败：' + (error instanceof Error ? error.message : String(error)))
  } finally {
    try {
      rmSync(stagingRoot, { recursive: true, force: true })
    } catch {
      /* 忽略清理失败 */
    }
  }
}

export function describeBackupManifest(manifest: BackupManifest): string {
  const counts = SCOPE_KEYS.map(
    (scope) => `${backupScopeLabel(scope)} ${manifest.counts[scope].files} 个文件`,
  ).join('，')
  return `${counts}`
}
