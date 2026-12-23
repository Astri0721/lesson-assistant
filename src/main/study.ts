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
import {
  countStudyResult,
  emptyStudyQuizState,
  normalizeStudyQuiz,
  normalizeStudyQuizState,
  normalizeStudyResult,
} from '../shared/study-core.mjs'
import type {
  StudyDetail,
  StudyDocument,
  StudyDocumentInfo,
  StudyImportResult,
  StudyKind,
  StudyMeta,
  StudyQuiz,
  StudyQuizState,
  StudyResult,
  StudySnapshot,
  StudyStatus,
} from '../shared/study-types'
import type { AppPaths } from './paths'
import { classifyStudyFile, parseStudySource } from './study-parse'

const MAX_SOURCE_BYTES = 100 * 1024 * 1024
const PLUGIN_HEARTBEAT_TTL = 20000
const ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/
const QUESTION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/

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

  private quizFile(id: string): string {
    return join(this.itemDir(id), 'quiz.json')
  }

  private quizStateFile(id: string): string {
    return join(this.itemDir(id), 'quiz-state.json')
  }

  private jobFile(id: string): string {
    return join(this.jobsDir(), `${id}.json`)
  }

  private clearQuizFiles(id: string): void {
    rmSync(this.quizFile(id), { force: true })
    rmSync(this.quizStateFile(id), { force: true })
  }

  private quizMetaReset(): Partial<StudyMeta> {
    return {
      quizStatus: undefined,
      quizError: undefined,
      quizCount: undefined,
      quizWrongCount: undefined,
      quizAnsweredCount: undefined,
      quizUpdatedAt: undefined,
      quizModel: undefined,
    }
  }

  private readQuiz(id: string): StudyQuiz | null {
    try {
      if (!existsSync(this.quizFile(id))) return null
      const quiz = normalizeStudyQuiz(JSON.parse(readFileSync(this.quizFile(id), 'utf8'))) as StudyQuiz
      return quiz.questions.length > 0 ? quiz : null
    } catch {
      return null
    }
  }

  private readQuizState(id: string, quiz: StudyQuiz | null = this.readQuiz(id)): StudyQuizState {
    try {
      if (existsSync(this.quizStateFile(id))) {
        return normalizeStudyQuizState(JSON.parse(readFileSync(this.quizStateFile(id), 'utf8')), quiz) as StudyQuizState
      }
    } catch {
      /* 忽略损坏的练习记录 */
    }
    return emptyStudyQuizState() as StudyQuizState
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

  importNote(note: { id: string; title: string; subject: string; hash: string; body: string }) {
    this.ensureDirs()
    const existing = this.snapshot().items.find(item =>
      item.sourceNote?.id === note.id && item.sourceNote.hash === note.hash)
    if (existing) return { id: existing.id, duplicate: true }
    const id = randomUUID().replace(/-/g, '')
    const fileName = note.title.replace(/[\\/:*?"<>|]/g, '_') + '.md'
    const meta = this.newMeta(id, fileName, 'text', note.subject)
    meta.sourceNote = { id: note.id, hash: note.hash }
    mkdirSync(this.itemDir(id), { recursive: true })
    writeFileSync(join(this.itemDir(id), 'source.md'), note.body, 'utf8')
    this.writeMeta(meta)
    this.queue.push({ id, fileName, subject: meta.subject, kind: meta.kind })
    void this.drain()
    return { id, duplicate: false }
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
      this.clearQuizFiles(task.id)
      this.updateMeta(task.id, {
        ...this.quizMetaReset(),
        status: 'processing',
        progress: 6,
        stage: '正在读取并整理资料内容…',
        error: '',
      })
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
      this.writeJob(task.id, 'analyze')
    } catch (error) {
      this.updateMeta(task.id, {
        status: 'error',
        progress: 0,
        stage: '',
        error: errorText(error),
      })
    }
  }

  private writeJob(id: string, type: 'analyze' | 'quiz' = 'analyze'): void {
    this.ensureDirs()
    this.atomicWrite(this.jobFile(id), JSON.stringify({ id, type, itemId: id, createdAt: Date.now() }, null, 2) + '\n')
  }

  /** 应用启动/切换工作区时，把上次停在半路的资料重新接上。 */
  recover(): void {
    if (!this.paths.studyDir || !existsSync(this.itemsDir())) return
    try {
      for (const entry of readdirSync(this.itemsDir(), { withFileTypes: true })) {
        if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
        const meta = this.readMeta(entry.name)
        if (!meta) continue
        if (meta.status === 'done' && meta.quizStatus === 'processing') {
          if (!existsSync(this.jobFile(entry.name)) && !existsSync(this.quizFile(entry.name))) {
            this.writeJob(entry.name, 'quiz')
          }
          continue
        }
        if (meta.status !== 'processing') continue
        const hasDocument = existsSync(this.documentFile(entry.name))
        const hasJob = existsSync(this.jobFile(entry.name))
        if (hasDocument && !hasJob) {
          this.writeJob(entry.name, 'analyze')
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
        this.clearQuizFiles(id)
        const before = meta.warnings?.length ? meta.warnings : []
        this.writeMeta({
          ...meta,
          ...this.quizMetaReset(),
          status: 'processing',
          progress: 30,
          stage: '已重新排队，等待 AI 整理重点…',
          error: '',
          warnings: before,
          updatedAt: Date.now(),
        })
        this.writeJob(id, 'analyze')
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

  generateQuiz(id: string): { ok: boolean; message?: string } {
    if (!ID_PATTERN.test(id)) return { ok: false, message: '资料编号不合法' }
    const meta = this.readMeta(id)
    if (!meta) return { ok: false, message: '找不到这份资料' }
    if (meta.status !== 'done') return { ok: false, message: '资料整理完成后才能出题。' }
    if (!existsSync(this.resultFile(id))) return { ok: false, message: '还没有整理结果，无法出题。' }
    if (meta.quizStatus === 'processing' && existsSync(this.jobFile(id))) {
      return { ok: true, message: '题目正在生成中…' }
    }
    try {
      this.clearQuizFiles(id)
      this.updateMeta(id, {
        ...this.quizMetaReset(),
        quizStatus: 'processing',
        quizError: '',
        quizUpdatedAt: Date.now(),
      })
      this.writeJob(id, 'quiz')
      return { ok: true, message: '已提交出题任务，AI 正在根据重点出题…' }
    } catch (error) {
      return { ok: false, message: errorText(error) }
    }
  }

  answerQuiz(
    id: string,
    questionId: string,
    choice: number,
  ): { ok: boolean; message?: string; correct?: boolean; answer?: number; explanation?: string; state?: StudyQuizState; meta?: StudyMeta } {
    if (!ID_PATTERN.test(id)) return { ok: false, message: '资料编号不合法' }
    if (!QUESTION_ID_PATTERN.test(questionId)) return { ok: false, message: '题目编号不合法' }
    const meta = this.readMeta(id)
    if (!meta) return { ok: false, message: '找不到这份资料' }
    const quiz = this.readQuiz(id)
    if (!quiz) return { ok: false, message: '还没有题目，请先出题。' }
    const question = quiz.questions.find((row) => row.id === questionId)
    if (!question) return { ok: false, message: '这道题已经不存在，请重新出题。' }
    if (!Number.isInteger(choice) || choice < 0 || choice >= question.options.length) {
      return { ok: false, message: '选项不合法' }
    }
    try {
      const state = this.readQuizState(id, quiz)
      const correct = choice === question.answer
      state.answers[question.id] = { choice, correct, answeredAt: Date.now() }
      state.updatedAt = Date.now()
      this.atomicWrite(this.quizStateFile(id), JSON.stringify(state, null, 2) + '\n')
      const answers = quiz.questions.map((row) => state.answers[row.id]).filter(Boolean)
      const wrongCount = answers.filter((row) => row.correct === false).length
      const updatedMeta = this.updateMeta(id, {
        quizWrongCount: wrongCount,
        quizAnsweredCount: answers.length,
      })
      return {
        ok: true,
        correct,
        answer: question.answer,
        explanation: question.explanation,
        state,
        meta: updatedMeta ?? undefined,
      }
    } catch (error) {
      return { ok: false, message: errorText(error) }
    }
  }

  resetQuiz(id: string): { ok: boolean; message?: string } {
    if (!ID_PATTERN.test(id)) return { ok: false, message: '资料编号不合法' }
    const meta = this.readMeta(id)
    if (!meta) return { ok: false, message: '找不到这份资料' }
    try {
      rmSync(this.quizStateFile(id), { force: true })
      this.updateMeta(id, { quizWrongCount: 0, quizAnsweredCount: 0 })
      return { ok: true, message: '练习记录已清空' }
    } catch (error) {
      return { ok: false, message: errorText(error) }
    }
  }

  reference(id: string, questionId: string) {
    const detail = this.detail(id)
    const question = detail?.quiz?.questions.find(q => q.id === questionId)
    if (!detail || !question) throw new Error('资料或题目已变更，请重新打开练习')
    const ref = question.point?.trim()
    const points = detail.result?.keyPoints.filter(p => ref && (p.text === ref || p.source === ref)) ?? []
    if (points.length === 1) return { label: points[0].source || '对应重点', text: points[0].text }
    if (!existsSync(this.documentFile(id))) throw new Error('原文已移除')
    const doc = JSON.parse(readFileSync(this.documentFile(id), 'utf8')) as StudyDocument
    const block = ref && doc.blocks?.find(b => b.ref === ref)
    if (block) return { label: block.ref, text: block.text }
    return { label: '未定位到具体段落 · ' + detail.meta.title, text: doc.text || '暂无可读原文' }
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
    return { meta, result, document, quiz: this.readQuiz(id), quizState: this.readQuizState(id) }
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
