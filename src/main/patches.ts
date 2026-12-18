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

function patchCoursemap(file: string): PatchResult {
  const name = 'coursemap 提示词'
  if (!existsSync(file)) return { name, ok: false, target: file, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(file, 'utf8')
  if (text.includes('本章节重点公式') && text.includes('==🟡️')) return { name, ok: true, skipped: true, target: file, message: '已是新版提示词' }
  const idx = text.indexOf(OLD_PROMPT)
  if (idx === -1) return { name, ok: false, target: file, error: 'generate() 提示词锚点未找到（coursemap 版本可能变了）' }
  writeFileSync(file, text.replace(OLD_PROMPT, () => NEW_PROMPT), 'utf8')
  if (!readFileSync(file, 'utf8').includes('本章节重点公式')) return { name, ok: false, target: file, error: '写入后校验失败' }
  return { name, ok: true, applied: true, target: file, message: '已应用（需重启 DSH 生效）' }
}

function patchCoursemapHighlight(file: string): PatchResult {
  const name = 'coursemap 高亮归一化 v2'
  if (!existsSync(file)) return { name, ok: false, target: file, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(file, 'utf8')
  if (text.includes('TRAIL_PUNCT_HL')) return { name, ok: true, skipped: true, target: file, message: '高亮归一化已是 v2' }
  const anchor = "  return await callLlm(ctx, config, { system, messages: [userMsg(user)], maxTokens: config.maxTokens })\n}\n"
  const callAnchor = 'const md = await generate(ctx, config, { title: clean, subject, keywords, content })'
  if (!text.includes(anchor)) return { name, ok: false, target: file, error: 'generate() 结尾锚点未找到' }
  if (!text.includes(callAnchor)) return { name, ok: false, target: file, error: 'processTitle 的 generate 调用锚点未找到' }
  const helper = '\n' + V2_HIGHLIGHT + '\n\n'
  const next = text
    .replace(anchor, () => anchor.replace('\n}\n', helper + '\n}\n'))
    .replace(callAnchor, () => callAnchor.replace('const md =', 'let md =') + '\n      md = normalizeHighlights(md)')
  writeFileSync(file, next, 'utf8')
  const verify = readFileSync(file, 'utf8')
  if (!verify.includes('normalizeHighlights') || !verify.includes('md = normalizeHighlights(md)')) {
    return { name, ok: false, target: file, error: '写入后校验失败' }
  }
  return { name, ok: true, applied: true, target: file, message: '已应用（需重启 DSH 生效）' }
}

function patchCoursemapPromptExample(file: string): PatchResult {
  const name = 'coursemap 提示词高亮示例'
  if (!existsSync(file)) return { name, ok: false, target: file, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(file, 'utf8')
  if (text.includes('一个都不能少')) return { name, ok: true, skipped: true, target: file, message: '提示词示例已强化' }
  const v1Line = '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；== 必须成对、只包住被强调的词句，不跨行、不包整条要点）'
  if (!text.includes(v1Line)) return { name, ok: false, target: file, error: '提示词高亮说明锚点未找到' }
  const v2Line = '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；左 == 与右 == 一个都不能少、必须成对出现，只包住被强调的词句，不跨行、不包整条要点。示例：- 抓大头法：==🟡️看幂次，上大无穷下大零，相同则为系数比==）'
  writeFileSync(file, text.replace(v1Line, () => v2Line), 'utf8')
  if (!readFileSync(file, 'utf8').includes('一个都不能少')) return { name, ok: false, target: file, error: '写入后校验失败' }
  return { name, ok: true, applied: true, target: file, message: '已强化（需重启 DSH 生效）' }
}

const WORD_BODY = [
  '  function convertToDocx(mdPath, docxPath) {',
  '    // lesson-assistant: Word 由桌面端/桥接插件用纯 JS 生成，coursemap 不再依赖 Python。',
  '    return false',
  '  }',
].join('\n')

function patchCoursemapWord(file: string): PatchResult {
  const name = 'coursemap 脱离 Python'
  if (!existsSync(file)) return { name, ok: false, target: file, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(file, 'utf8')
  if (text.includes('lesson-assistant: Word 由桌面端')) return { name, ok: true, skipped: true, target: file, message: '已脱离 Python' }
  const start = text.indexOf('  function convertToDocx(mdPath, docxPath) {')
  if (start === -1) return { name, ok: false, target: file, error: 'convertToDocx 锚点未找到' }
  let depth = 0
  let end = -1
  for (let i = text.indexOf('{', start); i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        end = i + 1
        break
      }
    }
  }
  if (end === -1) return { name, ok: false, target: file, error: 'convertToDocx 结束括号未找到' }
  const next = text.slice(0, start) + WORD_BODY + text.slice(end)
  writeFileSync(file, next, 'utf8')
  if (!readFileSync(file, 'utf8').includes('lesson-assistant: Word 由桌面端')) return { name, ok: false, target: file, error: '写入后校验失败' }
  return { name, ok: true, applied: true, target: file, message: '已应用（需重启 DSH 生效）' }
}

export function applyCoursemapPatches(profileDir: string): PatchResult[] {
  const file = join(profileDir, 'node_modules', 'dsh-video-coursemap', 'lib', 'index.js')
  return [patchCoursemap(file), patchCoursemapHighlight(file), patchCoursemapPromptExample(file), patchCoursemapWord(file)]
}

export function patchSummary(results: PatchResult[]): string {
  return results
    .map((r) => `${r.ok ? '✅' : '❌'} ${r.name}${r.skipped ? ' — ' + (r.message || '已存在') : r.applied ? ' — ' + (r.message || '已应用') : r.error ? ' — ' + r.error : ''}`)
    .join('\n')
}

export { sha }
