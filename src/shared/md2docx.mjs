/**
 * md2docx.mjs — 把受控 Markdown 转成 Word 文档（.docx）。
 *
 * 这是原 patches/md2docx.py 的纯 JS 版本，使用 npm 包 `docx`，不再依赖 Python。
 * 支持：标题 #/##/###、无序列表 -（含缩进层级）、引用 >、```代码块```、
 * **加粗** / *斜体* 内联、==🟡️高亮==（黄色底 + 加粗）、$...$ / $$...$$ 公式
 * （等宽字体文本，不做 OMML 排版）、Markdown 管道表格（表头加粗 + 边框）；
 * 忽略 ---、HTML 注释、空行。mermaid mindmap 代码块渲染成原生 Word 大纲。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  HighlightColor,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx'

const TOKEN_RE = /(\$\$[^$\n]+\$\$|==[^=\n]+==|\$[^$\n]+\$|\*\*[^*]+\*\*|\*[^*]+\*)/

const BORDER = { style: BorderStyle.SINGLE, size: 4, color: '000000' }
const TABLE_BORDERS = {
  top: BORDER,
  bottom: BORDER,
  left: BORDER,
  right: BORDER,
  insideHorizontal: BORDER,
  insideVertical: BORDER,
}

const NUMBERING = {
  config: [
    {
      reference: 'md-bullets',
      levels: [0, 1, 2].map((level) => ({
        level,
        format: LevelFormat.BULLET,
        text: ['•', '◦', '▪'][level],
        alignment: AlignmentType.LEFT,
        style: {
          paragraph: {
            indent: { left: 720 + level * 720, hanging: 360 },
          },
        },
      })),
    },
  ],
}

function inlineRuns(text, { forceBold = false } = {}) {
  const runs = []
  for (const tok of String(text || '').split(TOKEN_RE)) {
    if (!tok) continue
    if (tok.startsWith('$$') && tok.endsWith('$$') && tok.length >= 4) {
      runs.push(new TextRun({ text: tok.slice(2, -2), font: 'Consolas', size: 20, bold: forceBold || undefined }))
    } else if (tok.startsWith('==') && tok.endsWith('==') && tok.length >= 4) {
      runs.push(new TextRun({ text: tok.slice(2, -2), bold: true, highlight: HighlightColor.YELLOW }))
    } else if (tok.startsWith('$') && tok.endsWith('$') && tok.length >= 2) {
      runs.push(new TextRun({ text: tok.slice(1, -1), font: 'Consolas', size: 20, bold: forceBold || undefined }))
    } else if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      runs.push(new TextRun({ text: tok.slice(2, -2), bold: true }))
    } else if (tok.startsWith('*') && tok.endsWith('*') && tok.length >= 2 && !tok.startsWith('**')) {
      runs.push(new TextRun({ text: tok.slice(1, -1), italics: true, bold: forceBold || undefined }))
    } else {
      runs.push(new TextRun({ text: tok, bold: forceBold || undefined }))
    }
  }
  return runs
}

function mindmapText(line) {
  let text = String(line || '').trim().replace(/^root\s*/, '')
  for (let n = 0; n < 3; n++) {
    if (text.startsWith('((') && text.endsWith('))')) text = text.slice(2, -2).trim()
    else if (text.startsWith('))') && text.endsWith('((')) text = text.slice(2, -2).trim()
    else if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1).trim()
    else if (text.startsWith('(') && text.endsWith(')')) text = text.slice(1, -1).trim()
    else if (text.startsWith('{') && text.endsWith('}')) text = text.slice(1, -1).trim()
    else break
  }
  return text
}

function isMindmap(codeLines) {
  const first = codeLines.find((line) => line.trim() !== '') || ''
  return first.trim().toLowerCase().startsWith('mindmap')
}

function renderMindmap(children, codeLines) {
  const nodes = []
  for (const raw of codeLines) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) continue
    if (line.trim().toLowerCase() === 'mindmap') continue
    const indent = line.length - line.trimStart().length
    const text = mindmapText(line)
    if (!text) continue
    nodes.push({ indent, text })
  }
  if (nodes.length === 0) return
  const rootIndent = Math.min(...nodes.map((node) => node.indent))
  const rootIndex = nodes.findIndex((node) => node.indent === rootIndent)
  children.push(
    new Paragraph({
      children: [new TextRun({ text: nodes[rootIndex].text, bold: true })],
    }),
  )
  const rest = nodes.filter((_, index) => index !== rootIndex)
  if (rest.length === 0) return
  const indents = [...new Set(rest.map((node) => node.indent))].sort((a, b) => a - b)
  const levelByIndent = new Map(indents.map((indent, index) => [indent, Math.min(index, 2)]))
  for (const node of rest) {
    children.push(
      new Paragraph({
        numbering: { reference: 'md-bullets', level: levelByIndent.get(node.indent) },
        children: inlineRuns(node.text),
      }),
    )
  }
}

function isTableRow(line) {
  const s = line.trim()
  return s.startsWith('|') && s.endsWith('|') && (s.match(/\|/g) || []).length >= 2
}

function isTableSep(line) {
  const s = line.trim()
  if (!(s.startsWith('|') && s.endsWith('|'))) return false
  const cells = s.slice(1, -1).split('|').map((cell) => cell.trim())
  return cells.length >= 1 && cells.every((cell) => /^:?-+:?$/.test(cell))
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
}

function renderTable(children, header, rows) {
  const ncols = Math.max(header.length, ...rows.map((row) => row.length))
  const cell = (text, bold) =>
    new TableCell({
      children: [
        new Paragraph({
          children: inlineRuns(text, { forceBold: bold }),
        }),
      ],
    })
  const tableRows = [
    new TableRow({
      tableHeader: true,
      children: Array.from({ length: ncols }, (_, j) => cell(header[j] ?? '', true)),
    }),
    ...rows.map(
      (row) =>
        new TableRow({
          children: Array.from({ length: ncols }, (_, j) => cell(row[j] ?? '', false)),
        }),
    ),
  ]
  children.push(
    new Table({
      rows: tableRows,
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: TABLE_BORDERS,
    }),
  )
  children.push(new Paragraph({ children: [] }))
}

function buildDocument(markdown) {
  const lines = String(markdown || '').split(/\r?\n/)
  const children = []
  let inCode = false
  let codeLines = []

  const flushCode = () => {
    if (codeLines.length > 0) {
      if (isMindmap(codeLines)) {
        renderMindmap(children, codeLines)
      } else {
        children.push(
          new Paragraph({
            indent: { left: 360 },
            children: codeLines.flatMap((line, index) =>
              new TextRun({
                text: line,
                break: index > 0 ? 1 : undefined,
                font: 'Consolas',
                size: 18,
              }),
            ),
          }),
        )
      }
    }
    inCode = false
    codeLines = []
  }

  for (let i = 0; i < lines.length; ) {
    const line = lines[i]
    const stripped = line.trim()

    if (stripped.startsWith('```')) {
      if (inCode) flushCode()
      else {
        inCode = true
        codeLines = []
      }
      i += 1
      continue
    }

    if (inCode) {
      codeLines.push(line)
      i += 1
      continue
    }

    if (stripped === '' || stripped === '---') {
      i += 1
      continue
    }
    if (stripped.startsWith('<!--') && stripped.endsWith('-->')) {
      i += 1
      continue
    }

    if (isTableRow(stripped)) {
      let j = i + 1
      while (j < lines.length && lines[j].trim() === '') j += 1
      if (j < lines.length && isTableSep(lines[j])) {
        const header = splitRow(stripped)
        const rows = []
        let k = j + 1
        while (k < lines.length && isTableRow(lines[k])) {
          rows.push(splitRow(lines[k]))
          k += 1
        }
        renderTable(children, header, rows)
        i = k
        continue
      }
    }

    if (stripped.startsWith('### ')) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: inlineRuns(stripped.slice(4)) }))
    } else if (stripped.startsWith('## ')) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: inlineRuns(stripped.slice(3)) }))
    } else if (stripped.startsWith('# ')) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: inlineRuns(stripped.slice(2)) }))
    } else if (stripped.startsWith('- ')) {
      const indent = line.length - line.trimStart().length
      const level = Math.min(Math.floor(indent / 2), 2)
      children.push(
        new Paragraph({
          numbering: { reference: 'md-bullets', level },
          children: inlineRuns(stripped.slice(2)),
        }),
      )
    } else if (stripped.startsWith('> ')) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: stripped.slice(2), italics: true, color: '555555' })],
        }),
      )
    } else {
      children.push(new Paragraph({ children: inlineRuns(stripped) }))
    }
    i += 1
  }

  if (inCode) flushCode()

  return new Document({
    styles: {
      default: {
        document: {
          run: {
            font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '宋体', cs: 'Calibri' },
            size: 22,
          },
          paragraph: { spacing: { after: 120, line: 276 } },
        },
        heading1: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '黑体' }, size: 36, bold: true, color: '000000' },
          paragraph: { spacing: { before: 240, after: 120 } },
        },
        heading2: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '黑体' }, size: 30, bold: true, color: '000000' },
          paragraph: { spacing: { before: 200, after: 100 } },
        },
        heading3: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '黑体' }, size: 26, bold: true, color: '000000' },
          paragraph: { spacing: { before: 160, after: 80 } },
        },
      },
    },
    numbering: NUMBERING,
    sections: [{ children }],
  })
}

/** 把 Markdown 字符串转换并写入 docx 文件（异步：Packer.toBuffer 为 Promise）。 */
export async function convertMarkdownToDocx(markdown, docxPath) {
  const dir = dirname(docxPath)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const doc = buildDocument(markdown)
  const buffer = await Packer.toBuffer(doc)
  writeFileSync(docxPath, buffer)
  return { ok: true, file: docxPath, bytes: buffer.length }
}

/** 把 Markdown 文件转换并写入 docx 文件。 */
export async function convertFileToDocx(mdPath, docxPath) {
  return convertMarkdownToDocx(readFileSync(mdPath, 'utf8'), docxPath)
}

/** 与旧版 CLI 函数名保持一致。 */
export async function convert(mdPath, docxPath) {
  return convertFileToDocx(mdPath, docxPath)
}

export default convert
