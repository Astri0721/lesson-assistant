export type StudyKind = 'image' | 'pdf' | 'pptx' | 'docx' | 'text'
export type StudyStatus = 'processing' | 'done' | 'error'
export type StudyOrigin = 'teacher' | 'ai'

export interface StudyDocBlock {
  ref: string
  text: string
  /** 原文里的老师标注线索：加粗、高亮、下划线、重点字样、批注等。 */
  emphasis?: string[]
}

export interface StudyDocImage {
  ref: string
  label: string
  /** 相对 item 目录的图片路径，例如 assets/image-1.png。 */
  path: string
  mediaType: string
  ocrText?: string
}

export interface StudyDocument {
  version: 1
  id: string
  title: string
  fileName: string
  kind: StudyKind
  subject: string
  createdAt: number
  text: string
  blocks: StudyDocBlock[]
  images: StudyDocImage[]
  warnings: string[]
}

export interface StudyMeta {
  sourceNote?: { id: string; hash: string }
  id: string
  title: string
  subject: string
  fileName: string
  kind: StudyKind
  status: StudyStatus
  progress: number
  stage: string
  error: string
  warnings: string[]
  createdAt: number
  updatedAt: number
  resultUpdatedAt?: number
  model?: string
  counts?: StudyResultCounts
  quizStatus?: 'processing' | 'done' | 'error'
  quizError?: string
  quizCount?: number
  quizWrongCount?: number
  quizAnsweredCount?: number
  quizUpdatedAt?: number
  quizModel?: string
}

export interface StudyResultCounts {
  keyPoints: number
  teacherPoints: number
  formulas: number
  terms: number
  pitfalls: number
}

export interface StudyKeyPoint {
  text: string
  origin: StudyOrigin
  source: string
  note?: string
}

export interface StudyFormula {
  name: string
  expression: string
  source: string
  note?: string
}

export interface StudyTerm {
  term: string
  definition: string
  source: string
  note?: string
}

export interface StudyPitfall {
  text: string
  source: string
  note?: string
}

export interface StudyResult {
  version: 1
  summary: string
  keyPoints: StudyKeyPoint[]
  formulas: StudyFormula[]
  terms: StudyTerm[]
  pitfalls: StudyPitfall[]
  generatedAt: number
  model?: string
}

export interface StudyDocumentInfo {
  textChars: number
  blocks: number
  images: number
  warnings: string[]
}

export interface StudyDetail {
  meta: StudyMeta
  result: StudyResult | null
  document: StudyDocumentInfo | null
  quiz: StudyQuiz | null
  quizState: StudyQuizState
}

export interface StudyQuizQuestion {
  id: string
  stem: string
  options: string[]
  /** 正确选项的下标（从 0 开始）。 */
  answer: number
  explanation: string
  /** 对应资料重点/来源位置。 */
  point?: string
}

export interface StudyQuiz {
  version: 1
  generatedAt: number
  questions: StudyQuizQuestion[]
  model?: string
}

export interface StudyQuizAnswer {
  choice: number
  correct: boolean
  answeredAt: number
}

export interface StudyQuizState {
  version: 1
  answers: Record<string, StudyQuizAnswer>
  updatedAt: number
}

export interface StudySnapshot {
  at: number
  pluginOnline: boolean
  pluginAt: number
  items: StudyMeta[]
}

export interface StudyImportResult {
  ok: boolean
  imported: number
  errors: string[]
  items: StudyMeta[]
  message?: string
}
