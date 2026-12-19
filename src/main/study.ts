import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { countStudyResult, normalizeStudyResult } from '../shared/study-core.mjs'
import type {
  StudyDetail,
  StudyDocument,
  StudyDocumentInfo,
  StudyImportResult,
  StudyKind,
  StudyMeta,
  StudyResult,
  StudySnapshot,
  StudyStatus,
} from '../shared/study-types'
import type { AppPaths } from './paths'
import { classifyStudyFile, parseStudySource } from './study-parse'

const MAX_SOURCE_BYTES = 100 * 1024 * 1024
const PLUGIN_HEARTBEAT_TTL = 20000
const ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/

interface StudyTask {
  id: string
  fileName: string
  subject: string
  kind: StudyKind
}

function cleanSubject(value: unknown): string {
  const subject = String(value ?? '').trim().slice(0, 40)
  return subject || '未分类'
}

function titleFromFile(fileName: string): string {
  const title = basename(fileName, extname(fileName)).trim()
  return title || '未命名资料'
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class StudyService {
  paths: AppPaths
  private queue: StudyTask[] = []
  private draining = false

  constructor(paths: AppPaths) {
    this.paths = paths
  }

  updatePaths(paths: AppPaths): void {
    this.paths = paths
    this.queue = []
  }

  private root(): string {
    return this.paths.studyDir || join(this.paths.workspace, '复习资料')
  }

  private itemsDir(): string {
    return join(this.root(), 'items')
  }

  private jobsDir(): string {
    return join(this.root(), 'jobs')
  }

  private ensureDirs(): void {
    mkdirSync(this.itemsDir(), { recursive: true })
    mkdirSync(this.jobsDir(), { recursive: true })
  }

  private itemDir(id: string): string {
    return join(this.itemsDir(), id)
  }

  private metaFile(id: string): string {
    return join(this.itemDir(id), 'meta.json')
  }

  private resultFile(id: string): string {
    return join(this.itemDir(id), 'result.json')
  }

  private documentFile(id: string): string {
    return join(this.itemDir(id), 'document.json')
  }

  private jobFile(id: string): string {
    return join(this.jobsDir(), `${id}.json`)
  }

  private atomicWrite(file: string, content: string): void {
    mkdirSync(dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(temp, content, 'utf8')
    try {
      renameSync(temp, file)
    } catch {
      writeFileSync(file, content, 'utf8')
      try {
        rmSync(temp, { force: true })
      } catch {
        /* 忽略 */
      }
    }
  }

  private readMeta(id: string): StudyMeta | null {
    if (!ID_PATTERN.test(id)) return null
    try {
      const raw = JSON.parse(readFileSync(this.metaFile(id), 'utf8')) as StudyMeta
      if (!raw || typeof raw !== 'object' || raw.id !== id) return null
      return raw
    } catch {
      return null
    }
  }

  private writeMeta(meta: StudyMeta): StudyMeta {
    meta.updatedAt = Date.now()
    this.atomicWrite(this.metaFile(meta.id), JSON.stringify(meta, null, 2) + '\n')
    return meta
  }

  private updateMeta(id: string, patch: Partial<StudyMeta>): StudyMeta | null {
    const meta = this.readMeta(id)
    if (!meta) return null
    return this.writeMeta({ ...meta, ...patch, id, updatedAt: Date.now() })
  }

  private newMeta(id: string, fileName: string, kind: StudyKind, subject: string): StudyMeta {
    const now = Date.now()
    return {
      id,
      title: titleFromFile(fileName),
      subject: cleanSubject(subject),
      fileName,
      kind,
      status: 'processing',
      progress: 2,
      stage: '已排队，准备解析资料…',
      error: '',
      warnings: [],
      createdAt: now,
      updatedAt: now,
    }
  }

  async importPaths(files: string[], subjectInput: string): Promise<StudyImportResult> {
    this.ensureDirs()
    const subject = cleanSubject(subjectInput)
    const errors: string[] = []
    const items: StudyMeta[] = []
    const list = (Array.isArray(files) ? files : []).map((row) => String(row || '').trim()).filter(Boolean)
    if (list.length === 0) {
      return { ok: false, imported: 0, errors: ['没有选择要导入的文件。'], items: [], message: '没有选择要导入的文件。' }
    }
    for (const sourcePath of list) {
      const fileName = basename(sourcePath)
      try {
        if (!existsSync(sourcePath)) throw new Error('文件不存在')
        const stat = statSync(sourcePath)
        if (!stat.isFile()) throw new Error('不是文件')
        if (stat.size <= 0) throw new Error('文件是空的')
        if (stat.size > MAX_SOURCE_BYTES) throw new Error('文件超过 100 MB，太大了')
        const kind = classifyStudyFile(fileName)
        const id = randomUUID().replace(/-/g, '')
        const dir = this.itemDir(id)
        mkdirSync(dir, { recursive: true })
        const ext = extname(fileName).toLowerCase()
        copyFileSync(sourcePath, join(dir, `source${ext || '.bin'}`))
        const meta = this.newMeta(id, fileName, kind, subject)
        this.writeMeta(meta)
        this.queue.push({ id, fileName, subject, kind })
        items.push(meta)
      } catch (error) {
        errors.push(`${fileName}：${errorText(error)}`)
      }
    }
    if (items.length > 0) void this.drain()
    return {
      ok: items.length > 0,
      imported: items.length,
      errors,
      items,
      ...(items.length === 0 && errors.length > 0 ? { message: errors[0] } : {}),
    }
  }

  async importImageBuffer(buffer: Buffer, fileName: string, subjectInput: string): Promise<StudyImportResult> {
    this.ensureDirs()
    const subject = cleanSubject(subjectInput)
    try {
      if (!buffer || buffer.length === 0) throw new Error('剪贴板里没有图片')
      if (buffer.length > MAX_SOURCE_BYTES) throw new Error('图片超过 100 MB，太大了')
      let cleanName = basename(fileName || `截图-${Date.now()}.png`).trim() || 'screenshot.png'
      if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(cleanName)) cleanName += '.png'
      const kind = classifyStudyFile(cleanName)
      const id = randomUUID().replace(/-/g, '')
      const dir = this.itemDir(id)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `source${extname(cleanName).toLowerCase() || '.png'}`), buffer)
      const meta = this.newMeta(id, cleanName, kind, subject)
      this.writeMeta(meta)
      this.queue.push({ id, fileName: cleanName, subject, kind })
      void this.drain()
      return { ok: true, imported: 1, errors: [], items: [meta] }
    } catch (error) {
      const message = errorText(error)
      return { ok: false, imported: 0, errors: [message], items: [], message }
    }
  }

  async importImageData(dataUrl: string, subjectInput: string): Promise<StudyImportResult> {
    const match = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,(.+)$/i.exec(String(dataUrl || ''))
    if (!match) {
      return { ok: false, imported: 0, errors: ['剪贴板或拖入的内容不是支持的图片格式。'], items: [], message: '图片格式不支持' }
    }
    const ext = match[1]!.toLowerCase() === 'jpeg' ? 'jpg' : match[1]!.toLowerCase()
    let buffer: Buffer
    try {
      buffer = Buffer.from(match[2]!, 'base64')
    } catch {
      return { ok: false, imported: 0, errors: ['图片数据无法解码。'], items: [], message: '图片数据无法解码' }
    }
    return this.importImageBuffer(buffer, `粘贴截图-${Date.now()}.${ext}`, subjectInput)
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      while (this.queue.length > 0) {
        const task = this.queue.shift()!
        await this.processTask(task)
      }
    } finally {
      this.draining = false
      if (this.queue.length > 0) void this.drain()
    }
  }

  private async processTask(task: StudyTask): Promise<void> {
    const meta = this.readMeta(task.id)
    if (!meta) return
    try {
      this.updateMeta(task.id, { status: 'processing', progress: 6, stage: '正在读取并整理资料内容…', error: '' })
      const document = await parseStudySource({
        id: task.id,
        title: meta.title,
        subject: meta.subject,
        fileName: meta.fileName,
        kind: task.kind,
        sourcePath: join(this.itemDir(task.id), `source${extname(task.fileName).toLowerCase()}`),
        itemDir: this.itemDir(task.id),
        ocrScript: this.paths.ocrScript || '',
        pdfWorkerPath: this.paths.pdfWorkerPath || '',
      })
      this.atomicWrite(this.documentFile(task.id), JSON.stringify(document, null, 2) + '\n')
      const warnings = document.warnings.slice(0, 12)
      this.updateMeta(task.id, {
        status: 'processing',
        progress: 30,
        stage: '资料已读取，等待 AI 整理重点（需要 DSH 引擎运行）…',
        warnings,
        error: '',
      })
      this.writeJob(task.id)
    } catch (error) {
      this.updateMeta(task.id, {
        status: 'error',
        progress: 0,
        stage: '',
        error: errorText(error),
      })
    }
  }

  private writeJob(id: string): void {
    this.ensureDirs()
    this.atomicWrite(this.jobFile(id), JSON.stringify({ id, createdAt: Date.now() }, null, 2) + '\n')
  }

  /** 应用启动/切换工作区时，把上次停在半路的资料重新接上。 */
  recover(): void {
    if (!this.paths.studyDir || !existsSync(this.itemsDir())) return
    try {
      for (const entry of readdirSync(this.itemsDir(), { withFileTypes: true })) {
        if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
        const meta = this.readMeta(entry.name)
        if (!meta || meta.status !== 'processing') continue
        const hasDocument = existsSync(this.documentFile(entry.name))
        const hasJob = existsSync(this.jobFile(entry.name))
        if (hasDocument && !hasJob) {
          this.writeJob(entry.name)
          continue
        }
        if (!hasDocument) {
          const ext = extname(meta.fileName).toLowerCase()
          if (existsSync(join(this.itemDir(entry.name), `source${ext}`))) {
            this.queue.push({ id: meta.id, fileName: meta.fileName, subject: meta.subject, kind: meta.kind })
          }
        }
      }
    } catch {
      /* 忽略恢复失败 */
    }
    if (this.queue.length > 0) void this.drain()
  }

  retry(id: string): { ok: boolean; message?: string } {
    if (!ID_PATTERN.test(id)) return { ok: false, message: '资料编号不合法' }
    const meta = this.readMeta(id)
    if (!meta) return { ok: false, message: '找不到这份资料' }
    try {
      const hasDocument = existsSync(this.documentFile(id))
      if (hasDocument) {
        const before = meta.warnings?.length ? meta.warnings : []
        this.writeMeta({
          ...meta,
          status: 'processing',
          progress: 30,
          stage: '已重新排队，等待 AI 整理重点…',
          error: '',
          warnings: before,
          updatedAt: Date.now(),
        })
        this.writeJob(id)
      } else {
        const ext = extname(meta.fileName).toLowerCase()
        if (!existsSync(join(this.itemDir(id), `source${ext}`))) {
          return { ok: false, message: '原始文件已丢失，无法重试，请重新导入。' }
        }
        this.writeMeta({
          ...meta,
          status: 'processing',
          progress: 2,
          stage: '已重新排队，准备解析资料…',
          error: '',
          warnings: [],
          updatedAt: Date.now(),
        })
        this.queue.push({ id, fileName: meta.fileName, subject: meta.subject, kind: meta.kind })
        void this.drain()
      }
      return { ok: true }
    } catch (error) {
      return { ok: false, message: errorText(error) }
    }
  }

  detail(id: string): StudyDetail | null {
    const meta = this.readMeta(id)
    if (!meta) return null
    let result: StudyResult | null = null
    try {
      if (existsSync(this.resultFile(id))) {
        result = normalizeStudyResult(JSON.parse(readFileSync(this.resultFile(id), 'utf8'))) as unknown as StudyResult
      }
    } catch {
      result = null
    }
    let document: StudyDocumentInfo | null = null
    try {
      if (existsSync(this.documentFile(id))) {
        const doc = JSON.parse(readFileSync(this.documentFile(id), 'utf8')) as StudyDocument
        document = {
          textChars: String(doc.text || '').length,
          blocks: Array.isArray(doc.blocks) ? doc.blocks.length : 0,
          images: Array.isArray(doc.images) ? doc.images.length : 0,
          warnings: Array.isArray(doc.warnings) ? doc.warnings : [],
        }
      }
    } catch {
      document = null
    }
    return { meta, result, document }
  }

  statusCounts(meta: StudyMeta): StudyMeta {
    if (meta.status !== 'done' || meta.counts) return meta
    try {
      const raw = JSON.parse(readFileSync(this.resultFile(meta.id), 'utf8')) as StudyResult
      return { ...meta, counts: countStudyResult(raw) }
    } catch {
      return meta
    }
  }

  snapshot(): StudySnapshot {
    const at = Date.now()
    const items: StudyMeta[] = []
    try {
      if (existsSync(this.itemsDir())) {
        for (const entry of readdirSync(this.itemsDir(), { withFileTypes: true })) {
          if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
          const meta = this.readMeta(entry.name)
          if (!meta) continue
          items.push(this.statusCounts(meta))
        }
      }
    } catch {
      /* 忽略读取失败 */
    }
    items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    let pluginAt = 0
    try {
      const state = JSON.parse(readFileSync(join(this.root(), 'plugin-state.json'), 'utf8')) as { ts?: number; updatedAt?: number }
      pluginAt = Number(state.ts || state.updatedAt || 0)
    } catch {
      pluginAt = 0
    }
    return {
      at,
      pluginOnline: pluginAt > 0 && at - pluginAt < PLUGIN_HEARTBEAT_TTL,
      pluginAt,
      items,
    }
  }
}

export type { StudyStatus }
