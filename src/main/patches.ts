import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface PatchResult {
  name: string
  ok: boolean
  skipped?: boolean
  applied?: boolean
  target: string
  message?: string
  error?: string
}

const OLD_PROMPT = [
  '只返回 Markdown（不要任何解释、不要首尾多余说明），结构如下：',
  '',
  '## ${title}',
  '',
  '> 一句话简介（概括本视频核心内容）',
  '',
  '### 核心知识点',
  '- **主题一**',
  '  - 要点',
  '  - 要点',
  '',
  '### 弹幕与评论讨论焦点',
  '- 观众关注/讨论的重点（1~3 条）',
  '',
  '### 思维导图',
  '\\`\\`\\`mermaid',
  'mindmap',
  '  root((${safeTitle}))',
  '    ...',
  '\\`\\`\\`',
  '',
  "要求：${content ? '优先基于抓取到的简介/字幕/弹幕/评论提炼真实知识点，不要编造。' : '基于标题与关键词合理推断、通用化。'}全部用中文；知识点 8~20 条、分 2~3 层；mermaid 用 mindmap 语法、2~3 层、节点文字避免括号等特殊字符。",
].join('\n')

const NEW_PROMPT = [
  '只返回 Markdown（不要任何解释、不要首尾多余说明），结构如下：',
  '',
  '## ${title}',
  '',
  '> 一句话简介（概括本视频核心内容）',
  '',
  '### 核心知识点',
  '- **主题一**',
  '  - 要点',
  '  - 要点',
  '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；== 必须成对、只包住被强调的词句，不跨行、不包整条要点）',
  '',
  '### 本章节重点公式',
  '- **公式名称**：$LaTeX 公式$',
  '（只收集本节例题中实际引用过的数理公式；每条 = 中文公式名称 + LaTeX 表达式，用行内 $...$ 或块级 $$...$$；**不要引用具体例题的编号或上下文**；若本节没有引用任何公式，只写一行「（本节未引用公式）」）',
  '',
  '### 表格与结构图',
  '（只有当视频里确有表格/对比表/分类清单等信息时才写本节，否则整节省略）',
  '| 名称 | 说明 |',
  '| --- | --- |',
  '| … | … |',
  '（竖线 | 用于分割列、第二行用 --- 定义列标题；首尾也带竖线；最多 4 列、不超过 8 行数据）',
  '（若存在复杂关系图——流程、拓扑、依赖、状态迁移等——用 mermaid flowchart 或 graph 代码块表示；节点文字避免 ()、[]、{}、竖线、引号等特殊字符）',
  '',
  '### 弹幕与评论讨论焦点',
  '- 观众关注/讨论的重点（1~3 条）',
  '',
  '### 思维导图',
  '\\`\\`\\`mermaid',
  'mindmap',
  '  root((${safeTitle}))',
  '    ...',
  '\\`\\`\\`',
  '',
  "要求：${content ? '优先基于抓取到的简介/字幕/弹幕/评论提炼真实知识点，不要编造。' : '基于标题与关键词合理推断、通用化。'}全部用中文；知识点 8~20 条、分 2~3 层；mermaid 用 mindmap 语法、2~3 层、节点文字避免括号等特殊字符；表格/公式/高亮只基于视频真实内容，不得凭空编造。",
].join('\n')

const V2_HIGHLIGHT = [
  '// 高亮归一化（v2）：==🟡️重点概念== 的成对修复——模型经常漏左/右 == 或忘写 🟡️。',
  '// 规则：高亮不跨行；缺右 == 补到行尾（剔除尾部标点）；缺左 == 在 🟡️ 前补；两侧都缺用行尾边界包住。',
  'const TRAIL_PUNCT_HL = /[。．，,；;、：:！!？?）)]+$/',
  'function normalizeHighlights(text) {',
  "  return String(text || '').split('\\n').map((line) => {",
  "    const hasEmoji = line.includes('🟡️')",
  "    const eqCount = (line.match(/==/g) || []).length",
  '    if (!hasEmoji && eqCount === 0) return line',
  '    if (!hasEmoji) {',
  "      return line.replace(/==([^=\\n]+)==/g, (match, inner) => '==🟡️' + inner + '==')",
  '    }',
  "    const emojiIdx = line.indexOf('🟡️')",
  '    if (eqCount >= 2) {',
  "      return line.replace(/==([^=\\n]*)🟡️([^=\\n]*)==/g, (match, before, after) => '==🟡️' + before + after + '==')",
  '    }',
  '    if (eqCount === 1) {',
  "      if (line.slice(Math.max(0, emojiIdx - 2), emojiIdx) === '==') {",
  '        const body = line.slice(emojiIdx)',
  "        const trimmed = body.replace(TRAIL_PUNCT_HL, '')",
  '        const suffix = body.slice(trimmed.length)',
  "        return line.slice(0, emojiIdx) + trimmed + '==' + suffix",
  '      }',
  "      const eqIdx = line.indexOf('==')",
  '      if (eqIdx > emojiIdx) {',
  '        const before = line.slice(0, emojiIdx)',
  '        const body = line.slice(emojiIdx, eqIdx)',
  '        const suffix = line.slice(eqIdx + 2)',
  "        return before + '==' + body + '==' + suffix",
  '      }',
  '      return line',
  '    }',
  '    const body = line.slice(emojiIdx)',
  "    const trimmed = body.replace(TRAIL_PUNCT_HL, '')",
  '    const suffix = body.slice(trimmed.length)',
  "    return line.slice(0, emojiIdx) + '==' + trimmed + '==' + suffix",
  "  }).join('\\n')",
  '}',
].join('\n')

function sha(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12)
}

const WORD_BODY = [
  '  function convertToDocx(mdPath, docxPath) {',
  '    // lesson-assistant: Word 由桌面端/桥接插件用纯 JS 生成，coursemap 不再依赖 Python。',
  '    return false',
  '  }',
].join('\n')

export function applyCoursemapPatches(profileDir: string): PatchResult[] {
  const target = join(profileDir, 'node_modules', 'dsh-video-coursemap', 'lib', 'index.js')
  const names = ['coursemap 提示词', 'coursemap 高亮归一化 v2', 'coursemap 提示词高亮示例', 'coursemap 脱离 Python']
  const failure = (error: string): PatchResult[] => names.map((name) => ({ name, target, ok: false, error }))
  if (!existsSync(target)) return failure('找不到已安装的 dsh-video-coursemap')

  // Windows 安装包可能是 CRLF，旧版 Word 补丁还可能在同一文件混入 LF。
  const original = readFileSync(target, 'utf8')
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const source = original.replace(/\r\n/g, '\n')
  let text = source
  const results: PatchResult[] = []
  function record(index: number, before: string, skippedMessage: string): void {
    const name = names[index]!
    results.push(text === before
      ? { name, target, ok: true, skipped: true, message: skippedMessage }
      : { name, target, ok: true, applied: true, message: '已应用（需重启 DSH 生效）' })
  }

  if (text.includes(OLD_PROMPT)) {
    text = text.replace(OLD_PROMPT, () => NEW_PROMPT)
  } else if (!text.includes('本章节重点公式') || !text.includes('==🟡️')) {
    return failure('未识别 generate() 提示词，已保留原文件。请检查 coursemap 版本。')
  }
  record(0, source, '已是新版提示词')

  const beforeHighlight = text
  const returnLine = '  return await callLlm(ctx, config, { system, messages: [userMsg(user)], maxTokens: config.maxTokens })'
  const call = 'md = await generate(ctx, config, { title: clean, subject, keywords, content })'
  const normalizedCall = 'let ' + call + '\n      md = normalizeHighlights(md)'
  // 旧版把辅助函数插到了 generate 的 return 和右括号之间，processTitle 无法访问。
  const nested = returnLine + '\n' + V2_HIGHLIGHT + '\n\n\n}'
  const corrected = returnLine + '\n}\n\n' + V2_HIGHLIGHT
  if (text.includes(nested)) {
    text = text.replace(nested, () => corrected)
  } else if (!text.includes('TRAIL_PUNCT_HL')) {
    if (!text.includes(returnLine + '\n}')) return failure('未识别 generate() 结尾，已保留原文件')
    text = text.replace(returnLine + '\n}', () => corrected)
  }
  if (!text.includes(normalizedCall)) {
    if (!text.includes('const ' + call)) return failure('未识别 processTitle 的 generate 调用，已保留原文件')
    text = text.replace('const ' + call, () => normalizedCall)
  }
  record(1, beforeHighlight, '高亮归一化已是 v2')

  const beforeExample = text
  const v1Line = '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；== 必须成对、只包住被强调的词句，不跨行、不包整条要点）'
  const v2Line = '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；左 == 与右 == 一个都不能少、必须成对出现，只包住被强调的词句，不跨行、不包整条要点。示例：- 抓大头法：==🟡️看幂次，上大无穷下大零，相同则为系数比==）'
  if (!text.includes('一个都不能少')) {
    if (!text.includes(v1Line)) return failure('未识别提示词高亮说明，已保留原文件')
    text = text.replace(v1Line, () => v2Line)
  }
  record(2, beforeExample, '提示词示例已强化')

  const beforeWord = text
  if (!text.includes('lesson-assistant: Word 由桌面端')) {
    const start = text.indexOf('  function convertToDocx(mdPath, docxPath) {')
    const end = text.indexOf('\n  }\n', start)
    if (start < 0 || end < 0) return failure('未识别 convertToDocx，已保留原文件')
    text = text.slice(0, start) + WORD_BODY + text.slice(end + '\n  }'.length)
  }
  record(3, beforeWord, '已脱离 Python')

  // 全部匹配后才写入，避免下次启动时只剩部分补丁。
  if (text !== source) {
    const next = text.replace(/\n/g, eol)
    writeFileSync(target, next, 'utf8')
    if (readFileSync(target, 'utf8') !== next) return failure('coursemap 补丁写入后校验失败')
  }
  return results
}

export function patchSummary(results: PatchResult[]): string {
  return results
    .map((r) => `${r.ok ? '✅' : '❌'} ${r.name}${r.skipped ? ' — ' + (r.message || '已存在') : r.applied ? ' — ' + (r.message || '已应用') : r.error ? ' — ' + r.error : ''}`)
    .join('\n')
}

export { sha }
