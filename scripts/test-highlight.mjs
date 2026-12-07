#!/usr/bin/env node
/**
 * test-highlight.mjs — ==🟡️== 高亮归一化的用例测试
 * 用法：node scripts/test-highlight.mjs
 */

import { normalizeHighlights } from '../shared/highlight.mjs'

const cases = [
  // [输入行, 期望输出行]
  ['- 抓大头法：==看幂次，上大无穷下大零==', '- 抓大头法：==🟡️看幂次，上大无穷下大零=='],
  ['- 抓大头法：==🟡️看幂次，上大无穷下大零==', '- 抓大头法：==🟡️看幂次，上大无穷下大零=='],
  ['- 抓大头法：==🟡️看幂次，上大无穷下大零', '- 抓大头法：==🟡️看幂次，上大无穷下大零=='],
  ['- 抓大头法：==🟡️看幂次，上大无穷下大零。', '- 抓大头法：==🟡️看幂次，上大无穷下大零==。'],
  ['- 抓大头法：🟡️看幂次==', '- 抓大头法：==🟡️看幂次=='],
  ['- 抓大头法：🟡️看幂次，上大无穷下大零', '- 抓大头法：==🟡️看幂次，上大无穷下大零=='],
  ['- 抓大头法：🟡️看幂次，上大无穷下大零。', '- 抓大头法：==🟡️看幂次，上大无穷下大零==。'],
  ['- 一行两个：==🟡️口诀甲== 和 ==🟡️口诀乙==', '- 一行两个：==🟡️口诀甲== 和 ==🟡️口诀乙=='],
  ['- 普通要点，没有高亮', '- 普通要点，没有高亮'],
  ['| 表格 | 单元格 ==内容== |', '| 表格 | 单元格 ==🟡️内容== |'],
  ['- 等价无穷小：==只适用于乘除==，**别用于加减**', '- 等价无穷小：==🟡️只适用于乘除==，**别用于加减**'],
  ['- emoji 错位：==只适用🟡️于乘除==', '- emoji 错位：==🟡️只适用于乘除=='],
]

let failures = 0
for (const [input, expect] of cases) {
  const got = normalizeHighlights(input)
  const ok = got === expect
  if (!ok) failures += 1
  console.log((ok ? '✅ ' : '❌ ') + JSON.stringify(input))
  if (!ok) console.log('     期望: ' + JSON.stringify(expect) + '\n     实际: ' + JSON.stringify(got))
}
// 整篇多行
const full = normalizeHighlights('- 甲：==a==\n- 乙：🟡️b\n普通行\n- 丙：c==')
if (full !== '- 甲：==🟡️a==\n- 乙：==🟡️b==\n普通行\n- 丙：c==') {
  failures += 1
  console.log('❌ 整篇多行：\n' + full)
} else {
  console.log('✅ 整篇多行')
}
console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项')
if (failures > 0) process.exit(1)
