/**
 * dsh-study-notes — 复习资料整理桥
 *
 * 只做一件事：监听 App 写下的整理任务，读 document.json，调当前 DSH 模型，
 * 把整理结果写回 result.json 并更新 meta.json。
 */

import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { countStudyResult, normalizeStudyQuiz, normalizeStudyResult, parseJsonLoose } from '../shared/study-core.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_PROMPT_CHARS = 36000
const MAX_ATTACH_IMAGES = 6

export const name = 'dsh-study-notes'
export const inject = ['llm']

export const DEFAULTS = {
  studyDir: join(homedir(), '课程助手', '复习资料'),
  // 轮询间隔（毫秒）
  jobPollMs: 3000,
  // 单次模型调用最大输出 token
  maxTokens: 8000,
  provider: '',
  model: '',
}

function resolveConfig(raw = {}) {
  return { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

function atomicWrite(file, content) {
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

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim()
  return text.length > max ? text.slice(0, max) + '…' : text
}

const SYSTEM_PROMPT = [
  '你是一位严谨的课程复习资料整理助手。',
  '你的任务是把学生导入的课程资料（老师讲义、PPT、图片、课堂资料等）整理成方便复习的 JSON。',
  '硬性规则：',
  '1. 只根据提供的资料原文整理，严禁编造资料中不存在的事实、公式、定义或题目。',
  '2. 如果资料内容不足，就少写或留空，并在 note 里说明。',
  '3. keyPoints 的 origin 只有在原文/批注/高亮里明确是老师标注时写 "teacher"，其他由你判断的重点一律写 "ai"。',
  '4. 每一项的 source 写出来源位置（如 "第 3 页"、"第 2 张幻灯片"、"第 5 段"、"图片 1"）；无法定位就写 "AI 推断"。',
  '5. 输出必须是一个合法 JSON 对象，不要 markdown 代码块，不要 JSON 之外的任何解释文字。',
  '',
  'JSON 结构：',
  '{',
  '  "summary": "资料整体讲了什么（中文，分段用\\n）",',
  '  "keyPoints": [{"text":"重点内容","origin":"teacher 或 ai","source":"第 3 页","note":"可选补充"}],',
  '  "formulas": [{"name":"公式名称","expression":"公式表达式","source":"第 2 页","note":"可选说明"}],',
  '  "terms": [{"term":"术语","definition":"定义","source":"第 2 页","note":"可选"}],',
  '  "pitfalls": [{"text":"易错点","source":"第 4 页","note":"可选"}]',
  '}',
  'formulas、terms、pitfalls 没有内容就给空数组。',
].join('\n')

const QUIZ_SYSTEM_PROMPT = [
  '你是一位严谨的课程测验出题助手。',
  '你的任务是根据学生复习资料里已经整理出的重点，出 5 到 8 道单项选择题，用来检验学生是否掌握这些重点。',
  '硬性规则：',
  '1. 只能根据提供的复习重点和易错点出题，严禁引入资料中没有的知识，也不要出偏题怪题。',
  '2. 每道题必须有 4 个选项，且只有 1 个正确答案；answer 必须是正确选项的下标（从 0 开始，例如 A 对应 0，D 对应 3）。',
  '3. 优先覆盖 origin 为 teacher 的老师标注重点，其次是易错点和公式。',
  '4. 每道题的 explanation 要说明为什么正确、其他选项错在哪；point 写这道题考的是哪条重点（可带来源位置）。',
  '5. 不要重复出同一个知识点；题目数量不足时宁可少出。',
  '6. 输出必须是一个合法 JSON 对象，不要 markdown 代码块，不要 JSON 之外的任何解释文字。',
  '',
  'JSON 结构：',
  '{',
  '  "questions": [',
  '    {',
  '      "stem": "题干",',
  '      "options": ["选项 A", "选项 B", "选项 C", "选项 D"],',
  '      "answer": 0,',
  '      "explanation": "解析",',
  '      "point": "对应重点与来源"',
  '    }',
  '  ]',
  '}',
].join('\n')

function buildDocumentText(document) {
  const blocks = Array.isArray(document.blocks) ? document.blocks : []
  const images = Array.isArray(document.images) ? document.images : []
  const chunks = []
  let total = 0
  for (const block of blocks) {
    const ref = clip(block.ref, 80)
    const text = clip(block.text, 8000)
    const emphasis = Array.isArray(block.emphasis) && block.emphasis.length
      ? '\n  【原文标注线索】' + block.emphasis.map((line) => clip(line, 240)).join('；')
      : ''
    const piece = `[${ref}]\n${text}${emphasis}`
    if (total + piece.length > MAX_PROMPT_CHARS) {
      const remain = MAX_PROMPT_CHARS - total
      if (remain > 200) chunks.push(piece.slice(0, remain) + '\n（后续内容因长度被截断）')
      break
    }
    chunks.push(piece)
    total += piece.length
  }
  for (const image of images) {
    const label = clip(image.label || image.ref, 80)
    const ocr = clip(image.ocrText || '', 6000)
    if (total + ocr.length > MAX_PROMPT_CHARS) break
    chunks.push(`[${label} 的文字识别结果]\n${ocr || '（未识别到文字）'}`)
    total += ocr.length
  }
  if (!chunks.length) return ''
  const joined = chunks.join('\n\n')
  return joined.length > MAX_PROMPT_CHARS ? joined.slice(0, MAX_PROMPT_CHARS) : joined
}

function buildQuizPrompt(meta, result) {
  const keyPoints = (Array.isArray(result.keyPoints) ? result.keyPoints : []).slice(0, 40).map((point) => ({
    text: clip(point?.text, 600),
    origin: point?.origin === 'teacher' ? 'teacher' : 'ai',
    source: clip(point?.source, 120),
    note: clip(point?.note, 200),
  }))
  const pitfalls = (Array.isArray(result.pitfalls) ? result.pitfalls : []).slice(0, 25).map((pitfall) => ({
    text: clip(pitfall?.text, 500),
    source: clip(pitfall?.source, 120),
  }))
  const formulas = (Array.isArray(result.formulas) ? result.formulas : []).slice(0, 20).map((formula) => ({
    name: clip(formula?.name, 160),
    expression: clip(formula?.expression, 500),
    source: clip(formula?.source, 120),
  }))
  const terms = (Array.isArray(result.terms) ? result.terms : []).slice(0, 30).map((term) => ({
    term: clip(term?.term, 160),
    definition: clip(term?.definition, 400),
    source: clip(term?.source, 120),
  }))
  return [
    `学科：${clip(meta.subject, 60)}`,
    `资料标题：${clip(meta.title, 200)}`,
    '',
    '请根据下面的复习重点出题，输出规定的 JSON。',
    'summary: ' + clip(result.summary, 3000),
    'keyPoints:',
    JSON.stringify(keyPoints),
    'pitfalls:',
    JSON.stringify(pitfalls),
    'formulas:',
    JSON.stringify(formulas),
    'terms:',
    JSON.stringify(terms),
  ].join('\n')
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  const studyDir = resolve(String(config.studyDir || DEFAULTS.studyDir))
  const itemsDir = join(studyDir, 'items')
  const jobsDir = join(studyDir, 'jobs')
  const statePath = join(studyDir, 'plugin-state.json')
  const logPath = join(studyDir, 'plugin.log')
  mkdirSync(itemsDir, { recursive: true })
  mkdirSync(jobsDir, { recursive: true })

  let busy = false

  function logLine(message) {
    try {
      appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8')
    } catch {
      /* 忽略 */
    }
  }

  function heartbeat() {
    try {
      atomicWrite(statePath, JSON.stringify({ ts: Date.now(), version: 1, plugin: name }, null, 2) + '\n')
    } catch {
      /* 忽略 */
    }
  }

  function updateMeta(id, patch) {
    const file = join(itemsDir, id, 'meta.json')
    const meta = readJson(file)
    if (!meta || typeof meta !== 'object') return
    atomicWrite(file, JSON.stringify({ ...meta, ...patch, id, updatedAt: Date.now() }, null, 2) + '\n')
  }

  function removeJob(id) {
    try {
      rmSync(join(jobsDir, `${id}.json`), { force: true })
    } catch {
      /* 忽略 */
    }
  }

  function llmTarget() {
    if (config.provider && config.model) return { provider: config.provider, model: config.model }
    try {
      const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
      if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
        return selection
      }
    } catch {
      /* 忽略 */
    }
    try {
      const providers = (ctx.llm && ctx.llm.listProviders && ctx.llm.listProviders()) || []
      for (const provider of providers) {
        const modelId =
          (provider.models && provider.models[0] && provider.models[0].id) || provider.defaultModel || provider.model
        if (provider.id && modelId) return { provider: provider.id, model: modelId }
      }
    } catch {
      /* 忽略 */
    }
    return null
  }

  function userMessage(content) {
    return { role: 'user', id: randomUUID(), content }
  }

  async function callLlm({ target, text, imageRefs, extra, system = SYSTEM_PROMPT }) {
    const content = [{ type: 'text', text: extra ? `${text}\n\n${extra}` : text }]
    for (const ref of imageRefs) content.push({ type: 'image', attachment: ref })
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error('LLM 调用超时')), 300000)
    try {
      const stream = ctx.llm.stream({
        provider: target.provider,
        model: target.model,
        system,
        messages: [userMessage(content)],
        maxTokens: Number(config.maxTokens) || DEFAULTS.maxTokens,
        signal: ac.signal,
      })
      let output = ''
      let streamError = ''
      for await (const chunk of stream) {
        const kind = chunk && chunk.type ? chunk.type : 'unknown'
        if (typeof chunk?.text === 'string' && (kind === 'text-delta' || kind === 'text' || kind === 'content' || kind === 'message')) {
          output += chunk.text
        }
        if (kind === 'error') streamError = String(chunk.message || chunk.error || '')
      }
      if (streamError && !output.trim()) throw new Error(streamError.slice(0, 300))
      return output
    } finally {
      clearTimeout(timer)
    }
  }

  async function collectImages(id, itemDir, document) {
    const images = Array.isArray(document.images) ? document.images : []
    if (!images.length) return []
    let attachments = null
    try {
      attachments = typeof ctx.get === 'function' ? ctx.get('attachments') : null
    } catch {
      attachments = null
    }
    if (!attachments) return []
    const refs = []
    const root = resolve(itemDir)
    for (const image of images.slice(0, MAX_ATTACH_IMAGES)) {
      try {
        if (!image || typeof image.path !== 'string') continue
        const file = resolve(root, image.path)
        if (!file.startsWith(root + sep)) continue
        if (!existsSync(file)) continue
        const mediaType = IMAGE_TYPES.has(String(image.mediaType)) ? String(image.mediaType) : 'image/png'
        const data = new Uint8Array(readFileSync(file))
        const ref = await attachments.saveImage({
          data,
          mediaType,
          name: clip(image.label || `image-${id}`, 120),
        })
        if (ref) refs.push(ref)
      } catch (error) {
        logLine(`资料 ${id} 附加图片失败：${errorText(error)}`)
      }
    }
    return refs
  }

  async function processQuizJob(jobId, itemId, target) {
    const itemDir = join(itemsDir, itemId)
    const metaFile = join(itemDir, 'meta.json')
    const resultFile = join(itemDir, 'result.json')
    const meta = readJson(metaFile)
    if (!meta || typeof meta !== 'object') {
      removeJob(jobId)
      return
    }
    const result = readJson(resultFile)
    const hasContent =
      result &&
      typeof result === 'object' &&
      (Boolean(clip(result.summary, 10)) ||
        (Array.isArray(result.keyPoints) && result.keyPoints.length > 0) ||
        (Array.isArray(result.pitfalls) && result.pitfalls.length > 0) ||
        (Array.isArray(result.terms) && result.terms.length > 0) ||
        (Array.isArray(result.formulas) && result.formulas.length > 0))
    if (!hasContent) {
      updateMeta(itemId, {
        quizStatus: 'error',
        quizError: '还没有可用的整理结果，请先等资料整理完成再出题。',
        quizUpdatedAt: Date.now(),
      })
      removeJob(jobId)
      return
    }

    updateMeta(itemId, { quizStatus: 'processing', quizError: '' })
    const prompt = buildQuizPrompt(meta, result)
    try {
      let text = await callLlm({ target, text: prompt, imageRefs: [], system: QUIZ_SYSTEM_PROMPT })
      let parsed = parseJsonLoose(text)
      if (!parsed || typeof parsed !== 'object') {
        logLine(`资料 ${itemId} 出题返回无法解析，重试。片段：${clip(text, 200)}`)
        text = await callLlm({
          target,
          text: prompt,
          imageRefs: [],
          system: QUIZ_SYSTEM_PROMPT,
          extra: '上一次输出无法解析成 JSON。请务必只输出一个合法的 JSON 对象，不要 markdown 代码块或解释。',
        })
        parsed = parseJsonLoose(text)
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('AI 返回的题目不是合法 JSON，可以重试一次。')
      }
      const quiz = normalizeStudyQuiz(parsed, { generatedAt: Date.now(), model: target.model })
      if (!quiz.questions.length) {
        throw new Error('AI 没有返回可用题目，可以重试一次。')
      }
      atomicWrite(join(itemDir, 'quiz.json'), JSON.stringify(quiz, null, 2) + '\n')
      updateMeta(itemId, {
        quizStatus: 'done',
        quizError: '',
        quizCount: quiz.questions.length,
        quizWrongCount: 0,
        quizAnsweredCount: 0,
        quizUpdatedAt: Date.now(),
        quizModel: target.model,
      })
      removeJob(jobId)
      logLine(`资料 ${itemId} 出题完成，共 ${quiz.questions.length} 题，模型 ${target.model}`)
    } catch (error) {
      const message = clip(errorText(error), 600) || 'AI 出题失败'
      updateMeta(itemId, { quizStatus: 'error', quizError: message, quizUpdatedAt: Date.now() })
      removeJob(jobId)
      logLine(`资料 ${itemId} 出题失败：${message}`)
    }
  }

  async function processJob(id, target) {
    const job = readJson(join(jobsDir, `${id}.json`)) || { id }
    if (job && typeof job === 'object' && job.type === 'quiz') {
      const itemId =
        typeof job.itemId === 'string' && ID_PATTERN.test(job.itemId)
          ? job.itemId
          : typeof job.id === 'string' && ID_PATTERN.test(job.id)
            ? job.id
            : id
      await processQuizJob(id, itemId, target)
      return
    }
    const itemDir = join(itemsDir, id)
    const metaFile = join(itemDir, 'meta.json')
    const documentFile = join(itemDir, 'document.json')
    const resultFile = join(itemDir, 'result.json')
    const meta = readJson(metaFile)
    if (!meta || typeof meta !== 'object') {
      removeJob(id)
      return
    }
    const document = readJson(documentFile)
    if (!document || typeof document !== 'object') {
      updateMeta(id, { status: 'error', progress: 0, stage: '', error: '找不到解析后的资料内容，请重试。' })
      removeJob(id)
      return
    }

    const docText = buildDocumentText(document)
    const hasImages = Array.isArray(document.images) && document.images.length > 0
    if (!docText && !hasImages) {
      updateMeta(id, { status: 'error', progress: 0, stage: '', error: '资料里没有可识别的内容。' })
      removeJob(id)
      return
    }

    updateMeta(id, { status: 'processing', progress: 35, stage: '正在准备资料给 AI…', error: '' })

    let imageRefs = []
    try {
      let canSeeImages = false
      try {
        const info = await ctx.llm.resolveModelInfo?.(target.provider, target.model)
        const mods = info?.inputModalities
        canSeeImages = Array.isArray(mods) && mods.includes('image')
      } catch {
        canSeeImages = false
      }
      if (hasImages && canSeeImages) imageRefs = await collectImages(id, itemDir, document)
    } catch (error) {
      logLine(`资料 ${id} 图片检查失败：${errorText(error)}`)
    }
    if (!docText && imageRefs.length === 0) {
      const message = '没有提取到文字，而当前模型无法读取图片：请换用支持图片的模型，或先手工转成文字后再导入。'
      updateMeta(id, { status: 'error', progress: 0, stage: '', error: message })
      removeJob(id)
      logLine(`资料 ${id} 整理失败：${message}`)
      return
    }

    const kindLabel =
      document.kind === 'image'
        ? '图片'
        : document.kind === 'pdf'
          ? 'PDF'
          : document.kind === 'pptx'
            ? 'PPT'
            : document.kind === 'docx'
              ? 'Word'
              : '文本'
    const header = [
      `学科：${clip(meta.subject, 60)}`,
      `资料标题：${clip(meta.title, 200)}`,
      `资料类型：${kindLabel}`,
      '',
      '请整理下面这份课程资料，输出规定的 JSON。',
      imageRefs.length ? `随消息附上了 ${imageRefs.length} 张资料图片，请结合图片内容理解。` : '',
      '',
      '=== 资料原文 ===',
      docText || '（无文字）',
      '=== 资料原文结束 ===',
    ]
      .filter((line) => line !== '')
      .join('\n')

    const progressTimer = setInterval(() => {
      try {
        const current = readJson(metaFile)
        const progress = Math.min(88, Number(current?.progress || 35) + 3)
        updateMeta(id, { progress, stage: 'AI 正在整理重点…' })
      } catch {
        /* 忽略 */
      }
    }, 4000)

    try {
      let text = await callLlm({ target, text: header, imageRefs })
      let parsed = parseJsonLoose(text)
      if (!parsed || typeof parsed !== 'object') {
        logLine(`资料 ${id} 第一次返回无法解析，重试。片段：${clip(text, 200)}`)
        text = await callLlm({
          target,
          text: header,
          imageRefs,
          extra: '上一次输出无法解析成 JSON。请务必只输出一个合法的 JSON 对象，不要 markdown 代码块或解释。',
        })
        parsed = parseJsonLoose(text)
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('AI 返回的内容不是合法 JSON，可以重试一次。')
      }
      const result = normalizeStudyResult({ ...parsed, generatedAt: Date.now(), model: target.model })
      if (!result.summary && !result.keyPoints.length && !result.formulas.length && !result.terms.length && !result.pitfalls.length) {
        throw new Error('AI 返回了空结果，可以重试一次。')
      }
      atomicWrite(resultFile, JSON.stringify(result, null, 2) + '\n')
      updateMeta(id, {
        status: 'done',
        progress: 100,
        stage: '整理完成',
        error: '',
        counts: countStudyResult(result),
        resultUpdatedAt: Date.now(),
        model: target.model,
      })
      removeJob(id)
      logLine(`资料 ${id} 整理完成，模型 ${target.model}`)
    } catch (error) {
      const message = clip(errorText(error), 600) || 'AI 整理失败'
      updateMeta(id, { status: 'error', progress: 0, stage: '', error: message })
      removeJob(id)
      logLine(`资料 ${id} 整理失败：${message}`)
    } finally {
      clearInterval(progressTimer)
    }
  }

  async function tick() {
    if (busy) return
    busy = true
    try {
      let ids = []
      try {
        ids = readdirSync(jobsDir)
          .filter((file) => file.endsWith('.json'))
          .map((file) => file.slice(0, -5))
          .filter((id) => ID_PATTERN.test(id))
      } catch {
        ids = []
      }
      if (!ids.length) return
      const target = llmTarget()
      if (!target) {
        for (const jobId of ids.slice(0, 1)) {
          const job = readJson(join(jobsDir, `${jobId}.json`)) || { id: jobId }
          const itemId =
            typeof job.itemId === 'string' && ID_PATTERN.test(job.itemId)
              ? job.itemId
              : typeof job.id === 'string' && ID_PATTERN.test(job.id)
                ? job.id
                : jobId
          if (job.type === 'quiz') {
            updateMeta(itemId, {
              quizStatus: 'error',
              quizError: '没有可用模型：请先在 DSH 里选择一个模型，然后点重试。',
              quizUpdatedAt: Date.now(),
            })
          } else {
            updateMeta(itemId, {
              status: 'error',
              progress: 0,
              stage: '',
              error: '没有可用模型：请先在 DSH 里选择一个模型，然后点重试。',
            })
          }
          removeJob(jobId)
        }
        return
      }
      const id = ids[0]
      await processJob(id, target)
    } catch (error) {
      logLine('轮询任务异常：' + errorText(error))
    } finally {
      busy = false
    }
  }

  heartbeat()
  ctx.effect(() => {
    const hb = setInterval(heartbeat, 4000)
    const jobTimer = setInterval(() => void tick(), Math.max(1000, Number(config.jobPollMs) || 3000))
    void tick()
    return () => {
      clearInterval(hb)
      clearInterval(jobTimer)
    }
  }, 'dsh-study-notes: heartbeat + job poll')

  console.log('[dsh-study-notes] 已启动：任务目录 ' + jobsDir)
}
