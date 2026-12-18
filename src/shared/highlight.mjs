/**
 * highlight.mjs — ==🟡️重点概念== 高亮归一化（生成后修复，桥接与 coursemap 补丁共用同一实现）
 *
 * 背景：LLM 输出高亮时经常丢三落四——缺左 ==、缺右 ==、两边都缺、或忘写 🟡️。
 * 提示词管不住这种概率性行为，所以用行级规则修复（高亮不跨行是提示词里的硬约定）：
 *   1) ==内容==（无 emoji）→ 补成 ==🟡️内容==；
 *   2) ==🟡️内容（缺右）→ 补右 ==（到行尾，剔除尾部标点）；
 *   3) 🟡️内容==（缺左）→ 补左 ==；
 *   4) 🟡️内容（两边都缺）→ 用行尾边界包成 ==🟡️内容==；
 *   5) 已是 ==🟡️内容== 或整行无 ==/🟡️ → 原样。
 * 一行内出现两个独立高亮（4 个 ==）视为已规范，原样保留。
 */

const TRAIL_PUNCT = /[。．，,；;、：:！!？?）)]+$/

/**
 * @param {string} text 整篇 Markdown
 * @returns {string} 归一化后的 Markdown
 */
export function normalizeHighlights(text) {
  return String(text || '').split('\n').map(fixLine).join('\n')
}

function fixLine(line) {
  const hasEmoji = line.includes('🟡️')
  const eqCount = (line.match(/==/g) || []).length
  if (!hasEmoji && eqCount === 0) return line
  if (!hasEmoji) {
    // 只有 ==：成对的高亮补 emoji；不连续成对（如 a==b 之类）不动
    return line.replace(/==([^=\n]+)==/g, (match, inner) => '==🟡️' + inner + '==')
  }
  const emojiIdx = line.indexOf('🟡️')
  if (eqCount >= 2) {
    // 成对但 emoji 位置可能不在最左：统一成 ==🟡️内容==
    return line.replace(/==([^=\n]*)🟡️([^=\n]*)==/g, (match, before, after) => '==🟡️' + before + after + '==')
  }
  if (eqCount === 1) {
    if (line.slice(Math.max(0, emojiIdx - 2), emojiIdx) === '==') {
      // 缺右 ==：包到行尾（剔除尾部标点，标点留在外面）；🟡️ 已在左 == 之后，原样保留
      const body = line.slice(emojiIdx)
      const trimmed = body.replace(TRAIL_PUNCT, '')
      const suffix = body.slice(trimmed.length)
      return line.slice(0, emojiIdx) + trimmed + '==' + suffix
    }
    const eqIdx = line.indexOf('==')
    if (eqIdx > emojiIdx) {
      // 缺左 ==：🟡️ 已在右 == 之前，前面补 == 即可
      const before = line.slice(0, emojiIdx)
      const body = line.slice(emojiIdx, eqIdx)
      const suffix = line.slice(eqIdx + 2)
      return before + '==' + body + '==' + suffix
    }
    return line
  }
  if (eqCount === 0) {
    // 两边都缺：🟡️ 到行尾（剔除尾部标点）包进 ==
    const body = line.slice(emojiIdx)
    const trimmed = body.replace(TRAIL_PUNCT, '')
    const suffix = body.slice(trimmed.length)
    return line.slice(0, emojiIdx) + '==' + trimmed + '==' + suffix
  }
  return line
}
