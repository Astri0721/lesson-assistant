import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync, rmSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPaths, defaultSettings } from '../src/main/paths'
import { StudyService } from '../src/main/study'
import { normalizeStudyQuiz, normalizeStudyQuizState } from '../src/shared/study-core.mjs'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function serviceWithQuiz() {
  const root = mkdtempSync(join(tmpdir(), 'lesson-quiz-'))
  tempDirs.push(root)
  const settings = defaultSettings(join(root, 'workspace'))
  const paths = buildPaths(join(root, 'userData'), settings, {
    foregroundScript: join(root, 'poll-fg.ps1'),
    pluginSourceDir: join(root, 'plugin'),
  })
  const service = new StudyService(paths)
  const id = 'item-0001'
  const dir = join(paths.studyDir, 'items', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'meta.json'),
    JSON.stringify({
      id,
      title: '练习测试',
      subject: '未分类',
      fileName: 'test.docx',
      kind: 'docx',
      status: 'done',
      progress: 100,
      stage: '',
      error: '',
      warnings: [],
      counts: { keyPoints: 1, formulas: 0, terms: 0, pitfalls: 1 },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      quizStatus: 'done',
      quizCount: 2,
      quizAnsweredCount: 0,
      quizWrongCount: 0,
    }),
  )
  writeFileSync(
    join(dir, 'result.json'),
    JSON.stringify({
      summary: '测试摘要',
      keyPoints: [{ text: '重点', origin: 'teacher', source: '第 1 页' }],
      formulas: [],
      terms: [],
      pitfalls: [{ text: '易错', origin: 'ai', source: '' }],
    }),
  )
  writeFileSync(
    join(dir, 'quiz.json'),
    JSON.stringify({
      version: 1,
      generatedAt: Date.now(),
      questions: [
        { id: 'q1', stem: '第一题', options: ['A', 'B', 'C', 'D'], answer: 2, explanation: '因为 C' },
        { id: 'q2', stem: '第二题', options: ['甲', '乙', '丙', '丁'], answer: 0, explanation: '因为甲' },
      ],
    }),
  )
  return { service, id, paths }
}

describe('quiz normalization', () => {
  it('normalizes answers, drops invalid entries and deduplicates stems', () => {
    const quiz = normalizeStudyQuiz({
      questions: [
        { stem: 'Q1', options: ['a', 'b', 'c', 'd'], answer: 'C', explanation: 'ok' },
        { stem: 'q1', options: ['a', 'b'], answer: 0 },
        { stem: 'Q2', options: ['a', 'b'], answer: 'b', point: '重点' },
        { stem: 'Q3', options: ['a', 'b'], answer: 5 },
        { stem: 'Q4', options: ['a'], answer: 0 },
      ],
    })
    expect(quiz.version).toBe(1)
    expect(quiz.questions).toHaveLength(2)
    expect(quiz.questions[0]).toMatchObject({ id: 'q1', stem: 'Q1', answer: 2, explanation: 'ok' })
    expect(quiz.questions[1]).toMatchObject({ id: 'q2', stem: 'Q2', answer: 1, point: '重点' })
    const state = normalizeStudyQuizState(
      { answers: { q1: { choice: 2, correct: true, answeredAt: 123 }, q2: { choice: 0 }, ghost: { choice: 1 } } },
      quiz,
    )
    expect(Object.keys(state.answers).sort()).toEqual(['q1', 'q2'])
    expect(state.answers.q1).toMatchObject({ choice: 2, correct: true, answeredAt: 123 })
  })
})

describe('StudyService quiz flow', () => {
  it('submits a quiz job, answers questions, persists state and resets', () => {
    const { service, id, paths } = serviceWithQuiz()
    const detail = service.detail(id)!
    expect(detail.quiz?.questions.map((q) => q.id)).toEqual(['q1', 'q2'])

    const wrong = service.answerQuiz(id, 'q1', 0)
    expect(wrong.ok).toBe(true)
    expect(wrong.correct).toBe(false)
    expect(wrong.answer).toBe(2)
    expect(wrong.state?.answers.q1.correct).toBe(false)
    expect(wrong.meta).toMatchObject({ quizAnsweredCount: 1, quizWrongCount: 1 })

    const right = service.answerQuiz(id, 'q2', 0)
    expect(right.ok).toBe(true)
    expect(right.correct).toBe(true)
    expect(right.meta).toMatchObject({ quizAnsweredCount: 2, quizWrongCount: 1 })

    const reloaded = service.detail(id)!
    expect(reloaded.quizState?.answers.q2.correct).toBe(true)

    const reset = service.resetQuiz(id)
    expect(reset.ok).toBe(true)
    const afterReset = service.detail(id)!
    expect(afterReset.quizState?.answers).toEqual({})
    expect(afterReset.meta.quizAnsweredCount).toBe(0)

    const generated = service.generateQuiz(id)
    expect(generated.ok).toBe(true)
    const job = JSON.parse(readFileSync(join(paths.studyDir, 'jobs', `${id}.json`), 'utf8'))
    expect(job.type).toBe('quiz')
    expect(service.detail(id)!.meta.quizStatus).toBe('processing')
  })
})
