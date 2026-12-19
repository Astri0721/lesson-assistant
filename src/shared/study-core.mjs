/** 复习资料结果的标准化与合并（主进程与 DSH 插件共用同一套规则）。 */

export const STUDY_SCHEMA_VERSION = 1
export const STUDY_ORIGINS = ['teacher', 'ai']
export const QUIZ_SCHEMA_VERSION = 1

function text(value, max = 2000) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, max)
}

function list(value) {
  return Array.isArray(value) ? value : []
}

function dedupe(items, keyOf) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = keyOf(item)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function normalizeKeyPoint(row) {
  if (!row || typeof row !== 'object') return null
  const value = text(row.text, 800)
  if (!value) return null
  const origin = String(row.origin || '').toLowerCase() === 'teacher' ? 'teacher' : 'ai'
  const point = {
    text: value,
    origin,
    source: text(row.source, 160),
  }
  const note = text(row.note, 500)
  if (note) point.note = note
  return point
}

function normalizeFormula(row) {
  if (!row || typeof row !== 'object') return null
  const expression = text(row.expression, 1200)
  const name = text(row.name, 160)
  if (!expression && !name) return null
  const formula = {
    name: name || expression.slice(0, 80),
    expression: expression || name,
    source: text(row.source, 160),
  }
  const note = text(row.note, 500)
  if (note) formula.note = note
  return formula
}

function normalizeTerm(row) {
  if (!row || typeof row !== 'object') return null
  const term = text(row.term, 200)
  const definition = text(row.definition, 1000)
  if (!term || !definition) return null
  const item = { term, definition, source: text(row.source, 160) }
  const note = text(row.note, 500)
  if (note) item.note = note
  return item
}

function normalizePitfall(row) {
  if (!row || typeof row !== 'object') return null
  const value = text(row.text, 800)
  if (!value) return null
  const item = { text: value, source: text(row.source, 160) }
  const note = text(row.note, 500)
  if (note) item.note = note
  return item
}

export function emptyStudyResult() {
  return {
    version: STUDY_SCHEMA_VERSION,
    summary: '',
    keyPoints: [],
    formulas: [],
    terms: [],
    pitfalls: [],
    generatedAt: Date.now(),
  }
}

export function normalizeStudyResult(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {}
  const keyPoints = dedupe(
    list(obj.keyPoints).map(normalizeKeyPoint).filter(Boolean),
    (item) => item.text.toLowerCase(),
  )
  const formulas = dedupe(
    list(obj.formulas).map(normalizeFormula).filter(Boolean),
    (item) => item.expression.toLowerCase(),
  )
  const terms = dedupe(
    list(obj.terms).map(normalizeTerm).filter(Boolean),
    (item) => item.term.toLowerCase(),
  )
  const pitfalls = dedupe(
    list(obj.pitfalls).map(normalizePitfall).filter(Boolean),
    (item) => item.text.toLowerCase(),
  )
  const result = {
    version: STUDY_SCHEMA_VERSION,
    summary: text(obj.summary, 6000),
    keyPoints: keyPoints.slice(0, 80),
    formulas: formulas.slice(0, 50),
    terms: terms.slice(0, 80),
    pitfalls: pitfalls.slice(0, 50),
    generatedAt: Number.isFinite(Number(obj.generatedAt)) && Number(obj.generatedAt) > 0 ? Number(obj.generatedAt) : Date.now(),
  }
  const model = text(obj.model, 200)
  if (model) result.model = model
  return result
}

export function countStudyResult(result) {
  const rows = Array.isArray(result?.keyPoints) ? result.keyPoints : []
  return {
    keyPoints: rows.length,
    teacherPoints: rows.filter((row) => row?.origin === 'teacher').length,
    formulas: Array.isArray(result?.formulas) ? result.formulas.length : 0,
    terms: Array.isArray(result?.terms) ? result.terms.length : 0,
    pitfalls: Array.isArray(result?.pitfalls) ? result.pitfalls.length : 0,
  }
}

/** 合并多段抽取结果：用于最后合并调用失败时的确定性兜底。 */
export function mergeStudyResults(partials) {
  const rows = list(partials).filter((row) => row && typeof row === 'object')
  const merged = {
    version: STUDY_SCHEMA_VERSION,
    summary: rows
      .map((row) => text(row.summary, 3000))
      .filter(Boolean)
      .filter((value, index, all) => all.indexOf(value) === index)
      .join('\n\n')
      .slice(0, 6000),
    keyPoints: rows.flatMap((row) => list(row.keyPoints)),
    formulas: rows.flatMap((row) => list(row.formulas)),
    terms: rows.flatMap((row) => list(row.terms)),
    pitfalls: rows.flatMap((row) => list(row.pitfalls)),
    generatedAt: Date.now(),
  }
  return normalizeStudyResult(merged)
}

export function parseJsonLoose(textValue) {
  const raw = String(textValue || '').trim()
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    /* 继续 */
  }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) {
    try {
      return JSON.parse(fence[1].trim())
    } catch {
      /* 继续 */
    }
  }
  const m = raw.match(/\{[\s\S]*\}/)
  if (!m) {
    const arr = raw.match(/\[[\s\S]*\]/)
    if (!arr) return null
    try {
      return JSON.parse(arr[0])
    } catch {
      return null
    }
  }
  try {
    return JSON.parse(m[0])
  } catch {
    /* 继续 */
  }
  try {
    return JSON.parse(
      m[0]
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3'),
    )
  } catch {
    return null
  }
}

function normalizeQuizQuestion(row) {
  if (!row || typeof row !== 'object') return null
  const stem = text(row.stem ?? row.question ?? row.title, 2000)
  const rawOptions = Array.isArray(row.options) ? row.options : []
  const options = rawOptions.map((option) => text(option, 600)).filter(Boolean).slice(0, 6)
  if (!stem || options.length < 2) return null
  const rawAnswer = row.answer ?? row.correct ?? row.answerIndex
  let answer = -1
  if (typeof rawAnswer === 'number' && Number.isFinite(rawAnswer)) {
    answer = Math.trunc(rawAnswer)
  } else if (typeof rawAnswer === 'string') {
    const value = rawAnswer.trim().toUpperCase()
    if (/^[A-F]$/.test(value)) answer = value.charCodeAt(0) - 65
    else if (/^\d+$/.test(value)) answer = Number(value)
    else {
      answer = options.findIndex((option) => option.toUpperCase() === value)
    }
  }
  if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) return null
  const question = {
    stem,
    options,
    answer,
    explanation: text(row.explanation ?? row.analysis, 3000),
  }
  const point = text(row.point ?? row.source ?? row.keyPoint, 300)
  if (point) question.point = point
  return question
}

/** 标准化 AI 出的选择题，非法题目会被直接丢弃；至少保留一个合法题目由调用方判断。 */
export function normalizeStudyQuiz(raw, extra = {}) {
  const obj = Array.isArray(raw) ? { questions: raw } : raw && typeof raw === 'object' ? raw : {}
  const seen = new Set()
  const questions = []
  for (const row of list(obj.questions)) {
    const question = normalizeQuizQuestion(row)
    if (!question) continue
    const key = question.stem.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    questions.push({ id: `q${questions.length + 1}`, ...question })
    if (questions.length >= 20) break
  }
  const generatedAt = Number(obj.generatedAt ?? extra.generatedAt)
  const quiz = {
    version: QUIZ_SCHEMA_VERSION,
    generatedAt: Number.isFinite(generatedAt) && generatedAt > 0 ? generatedAt : Date.now(),
    questions,
  }
  const model = text(obj.model ?? extra.model, 200)
  if (model) quiz.model = model
  return quiz
}

export function emptyStudyQuizState() {
  return { version: QUIZ_SCHEMA_VERSION, answers: {}, updatedAt: Date.now() }
}

export function normalizeStudyQuizState(raw, quiz) {
  const obj = raw && typeof raw === 'object' ? raw : {}
  const validIds = new Set(list(quiz?.questions).map((question) => question?.id).filter(Boolean))
  const answers = {}
  if (obj.answers && typeof obj.answers === 'object' && !Array.isArray(obj.answers)) {
    for (const [id, row] of Object.entries(obj.answers)) {
      if (!row || typeof row !== 'object' || !Number.isInteger(Number(row.choice))) continue
      if (validIds.size > 0 && !validIds.has(id)) continue
      const choice = Number(row.choice)
      if (choice < 0) continue
      answers[id] = {
        choice,
        correct: row.correct === true,
        answeredAt: Number.isFinite(Number(row.answeredAt)) ? Number(row.answeredAt) : Date.now(),
      }
    }
  }
  const updatedAt = Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : 0
  return { version: QUIZ_SCHEMA_VERSION, answers, updatedAt }
}
