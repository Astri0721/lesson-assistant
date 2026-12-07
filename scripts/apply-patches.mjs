#!/usr/bin/env node
/**
 * apply-patches.mjs — 把工作区补丁应用到「已安装的第三方包副本」上（幂等）。
 *
 * 补丁 1：dsh-video-coursemap 的生成提示词（前台自动检测链路的笔记结构）
 *   - 目标：C:\Users\<你>\.dsh\profiles\web\node_modules\dsh-video-coursemap\lib\index.js
 *   - 内容：核心知识点加 🟡️ 高亮规则 + 「本章节重点公式」节 + 「表格与结构图」节
 *   - 生效：需重启 DSH（模块已加载进内存）
 * 补丁 2：md2docx.py（Markdown → Word：新增表格/高亮/公式渲染）
 *   - 目标：…\node_modules\dsh-video-coursemap\scripts\md2docx.py（整文件覆盖）
 *   - 生效：立即（coursemap 每次转换都重新 spawn python 读取）
 *
 * 用法：node scripts/apply-patches.mjs [--check]   （--check 只报告不修改）
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const CHECK_ONLY = process.argv.includes('--check')
const DSH_HOME = join(process.env.USERPROFILE || '', '.dsh')

const COURSEMAP_JS = join(DSH_HOME, 'profiles', 'web', 'node_modules', 'dsh-video-coursemap', 'lib', 'index.js')
const MD2DOCX_TARGET = join(DSH_HOME, 'profiles', 'web', 'node_modules', 'dsh-video-coursemap', 'scripts', 'md2docx.py')
const MD2DOCX_PATCH = join(ROOT, 'patches', 'md2docx.py')

// coursemap generate() 里 user 模板的「结构体」部分（不含开头的 视频标题/学科/关键词 行）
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
  '要求：${content ? \'优先基于抓取到的简介/字幕/弹幕/评论提炼真实知识点，不要编造。\' : \'基于标题与关键词合理推断、通用化。\'}全部用中文；知识点 8~20 条、分 2~3 层；mermaid 用 mindmap 语法、2~3 层、节点文字避免括号等特殊字符。',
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
  '要求：${content ? \'优先基于抓取到的简介/字幕/弹幕/评论提炼真实知识点，不要编造。\' : \'基于标题与关键词合理推断、通用化。\'}全部用中文；知识点 8~20 条、分 2~3 层；mermaid 用 mindmap 语法、2~3 层、节点文字避免括号等特殊字符；表格/公式/高亮只基于视频真实内容，不得凭空编造。',
].join('\n')

function sha(text) { return createHash('sha256').update(text).digest('hex').slice(0, 12) }

function patchCoursemap() {
  if (!existsSync(COURSEMAP_JS)) return { ok: false, target: COURSEMAP_JS, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(COURSEMAP_JS, 'utf8')
  const done = text.includes('本章节重点公式') && text.includes('==🟡️')
  if (done) return { ok: true, target: COURSEMAP_JS, skipped: true, message: '已是新版提示词' }
  const idx = text.indexOf(OLD_PROMPT)
  if (idx === -1) return { ok: false, target: COURSEMAP_JS, error: 'generate() 提示词锚点未找到（coursemap 版本可能变了，需人工核对）' }
  if (CHECK_ONLY) return { ok: true, target: COURSEMAP_JS, needed: true, message: '需要补丁（提示词还是旧版）' }
  // ⚠️ 用函数替换：字符串替换会把 $' / $$ 当特殊替换模式，$LaTeX 公式$ 会被拆坏
  const next = text.replace(OLD_PROMPT, () => NEW_PROMPT)
  writeFileSync(COURSEMAP_JS, next, 'utf8')
  const verify = readFileSync(COURSEMAP_JS, 'utf8')
  if (!verify.includes('本章节重点公式')) return { ok: false, target: COURSEMAP_JS, error: '写入后校验失败' }
  return { ok: true, target: COURSEMAP_JS, applied: true, message: '已应用（需重启 DSH 生效）' }
}

/** 补丁 3：coursemap 生成结果里的 ==内容== 补成 ==🟡️内容==（模型偶尔漏写 emoji）。 */
function patchCoursemapHighlight() {
  if (!existsSync(COURSEMAP_JS)) return { ok: false, target: COURSEMAP_JS, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(COURSEMAP_JS, 'utf8')
  if (text.includes('normalizeHighlights')) {
    return { ok: true, target: COURSEMAP_JS, skipped: true, message: '高亮归一化已就位' }
  }
  const anchor = "  return await callLlm(ctx, config, { system, messages: [userMsg(user)], maxTokens: config.maxTokens })\n}\n"
  if (!text.includes(anchor)) return { ok: false, target: COURSEMAP_JS, error: 'generate() 结尾锚点未找到（coursemap 版本可能变了）' }
  const callAnchor = "const md = await generate(ctx, config, { title: clean, subject, keywords, content })"
  if (!text.includes(callAnchor)) return { ok: false, target: COURSEMAP_JS, error: 'processTitle 的 generate 调用锚点未找到' }
  if (CHECK_ONLY) return { ok: true, target: COURSEMAP_JS, needed: true, message: '需要高亮归一化补丁' }
  const helper = [
    '',
    "// 高亮归一化：模型偶尔把 ==内容== 写成不带 🟡️ 的形态，统一补成 ==🟡️内容==。",
    'function normalizeHighlights(text) {',
    "  return String(text || '').replace(/==([^=\\n]+)==/g, (match, inner) => (inner.indexOf('🟡️') === 0 ? match : '==🟡️' + inner + '=='))",
    '}',
    '',
  ].join('\n')
  const next = text
    .replace(anchor, () => anchor.replace('\n}\n', helper + '\n}\n'))
    .replace(callAnchor, () => callAnchor.replace('const md =', 'let md =') + '\n      md = normalizeHighlights(md)')
  writeFileSync(COURSEMAP_JS, next, 'utf8')
  const verify = readFileSync(COURSEMAP_JS, 'utf8')
  if (!verify.includes('normalizeHighlights') || !verify.includes('md = normalizeHighlights(md)')) {
    return { ok: false, target: COURSEMAP_JS, error: '写入后校验失败' }
  }
  return { ok: true, target: COURSEMAP_JS, applied: true, message: '已应用（需重启 DSH 生效）' }
}

/** 补丁 4：coursemap 里的 normalizeHighlights 升级 v2（行级成对修复：漏左/右 == 或漏 🟡️）。 */
function patchCoursemapHighlightV2() {
  if (!existsSync(COURSEMAP_JS)) return { ok: false, target: COURSEMAP_JS, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(COURSEMAP_JS, 'utf8')
  if (text.includes('TRAIL_PUNCT_HL')) return { ok: true, target: COURSEMAP_JS, skipped: true, message: '高亮归一化已是 v2' }
  const v1Anchor = "// 高亮归一化：模型偶尔把 ==内容== 写成不带 🟡️ 的形态，统一补成 ==🟡️内容==。\nfunction normalizeHighlights(text) {\n  return String(text || '').replace(/==([^=\\n]+)==/g, (match, inner) => (inner.indexOf('🟡️') === 0 ? match : '==🟡️' + inner + '=='))\n}"
  if (!text.includes(v1Anchor)) return { ok: false, target: COURSEMAP_JS, error: 'v1 normalizeHighlights 锚点未找到（coursemap 版本可能变了）' }
  if (CHECK_ONLY) return { ok: true, target: COURSEMAP_JS, needed: true, message: '需要高亮归一化 v2 升级' }
  const v2 = [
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
    '        const trimmed = body.replace(TRAIL_PUNCT_HL, \'\')',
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
    '    const trimmed = body.replace(TRAIL_PUNCT_HL, \'\')',
    '    const suffix = body.slice(trimmed.length)',
    "    return line.slice(0, emojiIdx) + '==' + trimmed + '==' + suffix",
    "  }).join('\\n')",
    '}',
  ].join('\n')
  const next = text.replace(v1Anchor, () => v2)
  writeFileSync(COURSEMAP_JS, next, 'utf8')
  if (!readFileSync(COURSEMAP_JS, 'utf8').includes('TRAIL_PUNCT_HL')) return { ok: false, target: COURSEMAP_JS, error: '写入后校验失败' }
  return { ok: true, target: COURSEMAP_JS, applied: true, message: '已升级 v2（需重启 DSH 生效）' }
}

/** 补丁 5：coursemap 提示词里加「高亮成对 + 完整示例」。 */
function patchCoursemapPromptExample() {
  if (!existsSync(COURSEMAP_JS)) return { ok: false, target: COURSEMAP_JS, error: '找不到已安装的 dsh-video-coursemap' }
  const text = readFileSync(COURSEMAP_JS, 'utf8')
  if (text.includes('一个都不能少')) return { ok: true, target: COURSEMAP_JS, skipped: true, message: '提示词示例已强化' }
  const v1Line = '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；== 必须成对、只包住被强调的词句，不跨行、不包整条要点）'
  if (!text.includes(v1Line)) return { ok: false, target: COURSEMAP_JS, error: '提示词高亮说明锚点未找到' }
  if (CHECK_ONLY) return { ok: true, target: COURSEMAP_JS, needed: true, message: '需要提示词示例强化' }
  const v2Line = '（保持 8~20 条、2~3 层；其中的「重点概念」——某事物的常用性质、优缺点、解题方法/口诀/易错点，**不包括定义和原理**——用 ==🟡️概念或关键句== 高亮；左 == 与右 == 一个都不能少、必须成对出现，只包住被强调的词句，不跨行、不包整条要点。示例：- 抓大头法：==🟡️看幂次，上大无穷下大零，相同则为系数比==）'
  const next = text.replace(v1Line, () => v2Line)
  writeFileSync(COURSEMAP_JS, next, 'utf8')
  if (!readFileSync(COURSEMAP_JS, 'utf8').includes('一个都不能少')) return { ok: false, target: COURSEMAP_JS, error: '写入后校验失败' }
  return { ok: true, target: COURSEMAP_JS, applied: true, message: '已强化（需重启 DSH 生效）' }
}

function patchMd2docx() {
  if (!existsSync(MD2DOCX_PATCH)) return { ok: false, target: MD2DOCX_TARGET, error: '缺少 patches/md2docx.py' }
  const patch = readFileSync(MD2DOCX_PATCH, 'utf8')
  if (!existsSync(MD2DOCX_TARGET)) return { ok: false, target: MD2DOCX_TARGET, error: '找不到已安装的 md2docx.py' }
  const target = readFileSync(MD2DOCX_TARGET, 'utf8')
  if (target === patch) return { ok: true, target: MD2DOCX_TARGET, skipped: true, message: '已是新版（hash ' + sha(patch) + '）' }
  if (CHECK_ONLY) return { ok: true, target: MD2DOCX_TARGET, needed: true, message: '需要覆盖（与 patches/md2docx.py 不一致）' }
  writeFileSync(MD2DOCX_TARGET, patch, 'utf8')
  if (readFileSync(MD2DOCX_TARGET, 'utf8') !== patch) return { ok: false, target: MD2DOCX_TARGET, error: '写入后校验失败' }
  return { ok: true, target: MD2DOCX_TARGET, applied: true, message: '已覆盖（立即生效）' }
}

function main() {
  console.log(CHECK_ONLY ? 'apply-patches --check（只报告，不修改）' : 'apply-patches（应用补丁）')
  const results = [patchCoursemap(), patchCoursemapHighlight(), patchCoursemapHighlightV2(), patchCoursemapPromptExample(), patchMd2docx()]
  let failed = 0
  for (const r of results) {
    const mark = r.ok ? '✅' : '❌'
    const note = r.skipped ? r.message : r.needed ? r.message : r.applied ? r.message : ''
    console.log(mark + ' ' + r.target.split('node_modules').pop() + (note ? ' — ' + note : r.error ? ' — ' + r.error : ''))
    if (!r.ok) failed += 1
  }
  if (failed > 0) process.exit(1)
}

main()
