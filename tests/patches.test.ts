import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { applyCoursemapPatches } from '../src/main/patches'

const bundled = readFileSync('plugin/dsh-video-coursemap/lib/index.js', 'utf8').replace(/\r\n/g, '\n')
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function makeProfile(source: string) {
  const root = mkdtempSync(join(tmpdir(), 'coursemap-patch-test-'))
  tempDirs.push(root)
  const dir = join(root, 'node_modules', 'dsh-video-coursemap', 'lib')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'index.js')
  writeFileSync(file, source)
  return { file, read: () => readFileSync(file, 'utf8'), patch: () => applyCoursemapPatches(root) }
}

describe('coursemap compatibility patches', () => {
  it.each(['\n', '\r\n'])('preserves course content and line endings (%j) across retries', async (eol) => {
    const profile = makeProfile(bundled.replace(/\n/g, eol))
    expect(profile.patch().filter((p) => p.ok && p.applied)).toHaveLength(4)
    const patched = profile.read()
    expect(patched.replace(/\r\n/g, '\n').replace(/\n/g, eol)).toBe(patched)
    expect(patched).toContain('lesson-assistant: Word 由桌面端')
    expect(patched).toContain('md = normalizeHighlights(md)')

    const helpers = patched.slice(patched.indexOf('async function generate('), patched.indexOf('const PLUGIN_DIR'))
    const { generate, normalizeHighlights } = runInNewContext(helpers + '\n;({ generate, normalizeHighlights })', {
      mermaidSafe: String,
      userMsg: String,
      callLlm: (_ctx: unknown, _config: unknown, request: { messages: string[] }) => request.messages[0],
    })
    const prompt = await generate({}, {}, {
      title: '示例课程', subject: '数学', keywords: ['极限'], content: { transcript: '原视频字幕' },
    })
    for (const part of ['视频标题：示例课程', '学科：数学', '关键词：极限', '原视频字幕', '本章节重点公式', '一个都不能少']) {
      expect(prompt).toContain(part)
    }
    expect(normalizeHighlights('==重点==')).toBe('==🟡️重点==')
    expect(profile.patch().filter((p) => p.ok && p.skipped)).toHaveLength(4)
    expect(profile.read()).toBe(patched)
  })

  it('repairs a CRLF install where only the Word patch was applied with LF', () => {
    const profile = makeProfile(bundled.replace(/\n/g, '\r\n').replace(
      /  function convertToDocx[^]*?\r\n  }\r\n/,
      '  function convertToDocx(mdPath, docxPath) {\n    // lesson-assistant: Word 由桌面端\n    return false\n  }\r\n',
    ))
    expect(profile.patch().map((p) => p.ok && Boolean(p.applied))).toEqual([true, true, true, false])
    expect(profile.patch().every((p) => p.skipped)).toBe(true)
  })

  it('moves the legacy helper out of generate without duplicating it', () => {
    const profile = makeProfile(bundled)
    profile.patch()
    const correct = profile.read()
    const nested = correct.replace(/\n}\n\n(\/\/ 高亮归一化[^]*?\n})\n\n\/\/ 插件自身目录/, '\n$1\n\n\n}\n\n// 插件自身目录')
    expect(nested).not.toBe(correct)
    writeFileSync(profile.file, nested)
    expect(profile.patch().filter((p) => p.applied)).toHaveLength(1)
    expect(profile.read()).toBe(correct)
  })

  it('leaves incompatible source intact when a later patch cannot be applied', () => {
    const source = bundled.replace('function convertToDocx', 'function customConverter')
    const profile = makeProfile(source)
    expect(profile.patch().some((p) => !p.ok)).toBe(true)
    expect(profile.read()).toBe(source)
  })
})
