import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { nativeImage } from 'electron'
import { strFromU8, unzipSync } from 'fflate'
import { XMLParser } from 'fast-xml-parser'
import type { StudyDocBlock, StudyDocImage, StudyDocument, StudyKind } from '../shared/study-types'

const MAX_TEXT_CHARS = 120000
const MAX_PDF_PAGES = 200
const MAX_IMAGES = 12
const MAX_PDF_HIGHLIGHT_SNIPPETS = 8
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'])
const TEXT_EXTS = new Set(['.txt', '.md', '.markdown'])

export interface ParseInput {
  id: string
  title: string
  subject: string
  fileName: string
  kind: StudyKind
  sourcePath: string
  itemDir: string
  ocrScript: string
  pdfWorkerPath: string
}

export function classifyStudyFile(fileName: string): StudyKind {
  const ext = extname(fileName).toLowerCase()
  if (IMAGE_EXTS.has(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  if (ext === '.pptx') return 'pptx'
  if (ext === '.docx') return 'docx'
  if (TEXT_EXTS.has(ext)) return 'text'
  if (ext === '.doc' || ext === '.ppt') {
    throw new Error(`暂不支持旧格式 ${ext}，请在 Office / WPS 里另存为 ${ext === '.doc' ? '.docx' : '.pptx'} 后再导入。`)
  }
  throw new Error(`不支持的文件类型：${ext || '未知'}。支持图片、PDF、PPTX、DOCX、TXT、Markdown。`)
}

function clip(value: unknown, max = 1200): string {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .slice(0, max)
}

function snippet(value: string, max = 60): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > max ? clean.slice(0, max) + '…' : clean
}

function pushEmphasis(target: string[], label: string, content: string): void {
  const value = snippet(content)
  if (!value || target.length >= 10) return
  const text = `${label}：${value}`
  if (!target.includes(text)) target.push(text)
}

/* ── 图片与 OCR ── */

export interface NormalizedImage {
  buffer: Buffer
  mediaType: 'image/png' | 'image/jpeg'
  ext: '.png' | '.jpg'
  width: number
  height: number
}

export function normalizeStudyImage(input: Buffer | string): NormalizedImage {
  const image = typeof input === 'string' ? nativeImage.createFromPath(input) : nativeImage.createFromBuffer(input)
  if (image.isEmpty()) throw new Error('无法读取这张图片，文件可能已损坏或格式不受支持。')
  const size = image.getSize()
  const scale = Math.min(1, 2048 / Math.max(size.width, size.height))
  const normalized = scale < 1 ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'good' }) : image
  const normalizedSize = normalized.getSize()
  const png = normalized.toPNG()
  if (png.length <= 4 * 1024 * 1024) {
    return { buffer: png, mediaType: 'image/png', ext: '.png', width: normalizedSize.width, height: normalizedSize.height }
  }
  const jpeg = normalized.toJPEG(86)
  return { buffer: jpeg, mediaType: 'image/jpeg', ext: '.jpg', width: normalizedSize.width, height: normalizedSize.height }
}

function runOcr(scriptPath: string, imagePath: string): Promise<string> {
  if (!scriptPath || !existsSync(scriptPath)) return Promise.resolve('')
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Path', imagePath],
      { encoding: 'utf8', timeout: 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => resolve(error ? '' : String(stdout || '').trim().slice(0, 20000)),
    )
  })
}

/* ── XML 解析（DOCX / PPTX） ── */

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  textNodeName: '#text',
  trimValues: false,
  processEntities: true,
})

function tagName(node: unknown): string {
  if (!node || typeof node !== 'object') return ''
  for (const key of Object.keys(node as Record<string, unknown>)) {
    if (key === ':@' || key === '#text') continue
    return key
  }
  return ''
}

function localName(tag: string): string {
  const index = tag.indexOf(':')
  return index >= 0 ? tag.slice(index + 1) : tag
}

function childrenOf(node: unknown, tag: string): unknown[] {
  const value = (node as Record<string, unknown> | null)?.[tag]
  return Array.isArray(value) ? value : []
}

function attrsOf(node: unknown): Record<string, string> {
  const attrs = (node as Record<string, unknown> | null)?.[':@']
  return attrs && typeof attrs === 'object' ? (attrs as Record<string, string>) : {}
}

function attr(node: unknown, key: string): string {
  const attrs = attrsOf(node)
  for (const [name, value] of Object.entries(attrs)) {
    if (localName(name) === key) return String(value ?? '')
  }
  return ''
}

function flagOn(node: unknown, key: string, offValues = ['0', 'false', 'none', 'off']): boolean {
  const value = attr(node, key).toLowerCase()
  if (value === '') return true
  return !offValues.includes(value)
}

interface TextChunk {
  text: string
  emphasis: string[]
}

/** 收集段落里的 run（docx 的 w:r / pptx 的 a:r），保留加粗、高亮等线索。返回纯文本与标记片段。 */
function collectInline(
  nodes: unknown[],
  options: { runTags: Set<string>; textTags: Set<string>; breakTags: Set<string> },
): { text: string; marks: Array<{ label: string; text: string }> } {
  let text = ''
  const marks: Array<{ label: string; text: string }> = []
  const visit = (list: unknown[], inheritedFlags: string[]): void => {
    for (const node of list) {
      const tag = tagName(node)
      if (!tag) continue
      const local = localName(tag)
      if (local === 'p' || local === 'tbl') continue
      if (options.runTags.has(local)) {
        const flags: string[] = []
        let runText = ''
        for (const child of childrenOf(node, tag)) {
          const childTag = tagName(child)
          const childLocal = localName(childTag)
          if (childLocal === 'rPr' || childLocal === 'endParaRPr') {
            const props = childrenOf(child, childTag)
            for (const prop of props) {
              const propTag = localName(tagName(prop))
              if (propTag === 'b' || propTag === 'i') {
                if (propTag === 'b' && flagOn(prop, 'val')) flags.push('加粗')
                continue
              }
              if (propTag === 'u' && flagOn(prop, 'val', ['none', '0', 'false'])) flags.push('下划线')
              if (propTag === 'highlight' && flagOn(prop, 'val', ['none'])) flags.push('高亮')
              if (propTag === 'shd') {
                const fill = (attr(prop, 'fill') || attr(prop, 'val')).toLowerCase()
                if (fill && fill !== 'auto' && fill !== 'ffffff') flags.push('底纹')
              }
              if (propTag === 'strike' && flagOn(prop, 'val')) flags.push('删除线')
              if (propTag === 'color') {
                const color = attr(prop, 'val').toLowerCase()
                if (color && color !== 'auto' && color !== '000000') flags.push('彩色文字')
              }
            }
            // PowerPoint 把 b/i/u 直接写成 a:rPr 的属性，而不是子元素。
            if (attrsOf(child)['b'] === '1' || attrsOf(child)['b'] === 'true') flags.push('加粗')
            if (flagOn(child, 'u', ['none', '0', 'false'])) {
              // 只有确实带 u 属性时才算下划线。
              if (Object.keys(attrsOf(child)).some((name) => localName(name) === 'u')) flags.push('下划线')
            }
            continue
          }
          if (options.textTags.has(childLocal)) {
            runText += String((childrenOf(child, childTag)[0] as Record<string, unknown> | undefined)?.['#text'] ?? '')
            continue
          }
          if (options.breakTags.has(childLocal)) {
            runText += '\n'
            continue
          }
          if (childLocal === 'rPr' || childLocal === 'endParaRPr') continue
          visit(childrenOf(child, childTag), flags)
        }
        const clean = runText.replace(/\u000b/g, '\n')
        text += clean
        if (clean.trim() && (flags.length > 0 || inheritedFlags.length > 0)) {
          for (const label of new Set([...inheritedFlags, ...flags])) {
            if (label === '加粗' || label === '高亮' || label === '下划线' || label === '底纹' || label === '删除线' || label === '彩色文字') {
              marks.push({ label, text: clean.trim() })
            }
          }
        }
        continue
      }
      visit(childrenOf(node, tag), inheritedFlags)
    }
  }
  visit(nodes, [])
  // 段落属性也可能把整段标记为高亮或底纹。
  const paragraphFlags: string[] = []
  for (const node of nodes) {
    const tag = tagName(node)
    if (localName(tag) !== 'pPr') continue
    for (const prop of childrenOf(node, tag)) {
      const propTag = localName(tagName(prop))
      if (propTag === 'highlight' && flagOn(prop, 'val', ['none'])) paragraphFlags.push('高亮')
      if (propTag === 'shd') {
        const fill = (attr(prop, 'fill') || attr(prop, 'val')).toLowerCase()
        if (fill && fill !== 'auto' && fill !== 'ffffff') paragraphFlags.push('底纹')
      }
    }
  }
  if (paragraphFlags.length > 0 && text.trim()) {
    for (const label of new Set(paragraphFlags)) marks.push({ label: '整段' + label, text: text.trim() })
  }
  return { text, marks }
}

function collectParagraphs(nodes: unknown[], out: unknown[]): void {
  for (const node of nodes) {
    const tag = tagName(node)
    if (!tag) continue
    const local = localName(tag)
    if (local === 'p') {
      out.push(node)
      continue
    }
    collectParagraphs(childrenOf(node, tag), out)
  }
}

function paragraphText(node: unknown): { text: string; marks: Array<{ label: string; text: string }> } {
  const tag = tagName(node)
  const nodes = childrenOf(node, tag)
  return collectInline(nodes, {
    runTags: new Set(['r']),
    textTags: new Set(['t']),
    breakTags: new Set(['br', 'cr', 'tab']),
  })
}

function extractZipText(xml: string, blocks: StudyDocBlock[], refPrefix: string): void {
  const parsed = xmlParser.parse(xml) as unknown[]
  const paragraphs: unknown[] = []
  collectParagraphs(parsed, paragraphs)
  let count = 0
  for (const paragraph of paragraphs) {
    const { text, marks } = paragraphText(paragraph)
    const value = text.replace(/\u000b/g, '\n').trim()
    if (!value) continue
    count += 1
    const emphasis: string[] = []
    for (const mark of marks) {
      if (emphasis.length >= 10) break
      const line = `${mark.label}：${snippet(mark.text)}`
      if (!emphasis.includes(line)) emphasis.push(line)
    }
    blocks.push({ ref: `${refPrefix} ${count} 段`, text: value, ...(emphasis.length ? { emphasis } : {}) })
  }
}

function extractZipImages(
  entries: Record<string, Uint8Array>,
  pattern: RegExp,
): { files: Array<{ name: string; ext: string; data: Uint8Array }>; skipped: number } {
  const matched = Object.keys(entries)
    .filter((name) => pattern.test(name))
    .sort()
  const files: Array<{ name: string; ext: string; data: Uint8Array }> = []
  let skipped = 0
  for (const name of matched) {
    const ext = extname(name).toLowerCase()
    if (!IMAGE_EXTS.has(ext) || ext === '.bmp') continue
    const data = entries[name]!
    if (data.length < 8000) {
      skipped += 1
      continue
    }
    files.push({ name, ext, data })
    if (files.length >= MAX_IMAGES) break
  }
  return { files, skipped }
}

async function addZipImages(
  files: Array<{ name: string; ext: string; data: Uint8Array }>,
  itemDir: string,
  images: StudyDocImage[],
  warnings: string[],
  ocrScript: string,
  labelPrefix: string,
): Promise<void> {
  if (files.length === 0) return
  const assetsDir = join(itemDir, 'assets')
  mkdirSync(assetsDir, { recursive: true })
  let index = 0
  for (const file of files) {
    if (images.length >= MAX_IMAGES) {
      warnings.push(`图片超过 ${MAX_IMAGES} 张，其余图片未参与分析。`)
      break
    }
    index += 1
    try {
      const normalized = normalizeStudyImage(Buffer.from(file.data))
      const rel = `assets/image-${index}${normalized.ext}`
      const target = join(itemDir, rel)
      writeFileSync(target, normalized.buffer)
      const ocrText = await runOcr(ocrScript, target)
      images.push({
        ref: `${labelPrefix} ${index}`,
        label: `${labelPrefix} ${index}`,
        path: rel,
        mediaType: normalized.mediaType,
        ...(ocrText ? { ocrText } : {}),
      })
    } catch {
      warnings.push(`第 ${index} 张内嵌图片无法读取，已跳过。`)
    }
  }
}

async function parseDocx(input: ParseInput, warnings: string[]): Promise<{ blocks: StudyDocBlock[]; images: StudyDocImage[] }> {
  const files = unzipSync(new Uint8Array(readFileSync(input.sourcePath)))
  const documentXml = files['word/document.xml'] ? strFromU8(files['word/document.xml']!) : ''
  if (!documentXml) throw new Error('这个 DOCX 里找不到 word/document.xml，文件可能已损坏。')
  const blocks: StudyDocBlock[] = []
  extractZipText(documentXml, blocks, '文档')
  const images: StudyDocImage[] = []
  const found = extractZipImages(files, /^word\/media\//i)
  await addZipImages(found.files, input.itemDir, images, warnings, input.ocrScript, '文档内图片')
  return { blocks, images }
}

async function parsePptx(input: ParseInput, warnings: string[]): Promise<{ blocks: StudyDocBlock[]; images: StudyDocImage[] }> {
  const files = unzipSync(new Uint8Array(readFileSync(input.sourcePath)))
  const slides = Object.keys(files)
    .map((name) => ({ name, index: Number((name.match(/^ppt\/slides\/slide(\d+)\.xml$/i) || [])[1] || 0) }))
    .filter((row) => row.index > 0)
    .sort((a, b) => a.index - b.index)
  if (slides.length === 0) throw new Error('这个 PPTX 里没有找到幻灯片内容。')
  const blocks: StudyDocBlock[] = []
  const limit = Math.min(slides.length, 150)
  if (slides.length > limit) warnings.push(`PPT 共 ${slides.length} 页，只分析前 ${limit} 页。`)
  for (const slide of slides.slice(0, limit)) {
    const xml = strFromU8(files[slide.name]!)
    const pageBlocks: StudyDocBlock[] = []
    extractZipText(xml, pageBlocks, `第 ${slide.index} 张`)
    if (pageBlocks.length === 0) {
      blocks.push({ ref: `第 ${slide.index} 张幻灯片`, text: '（本页没有可提取的文字）' })
    } else {
      // 一页汇成一个 block，方便“来源=第 N 张幻灯片”。
      const text = pageBlocks.map((row) => row.text).join('\n')
      const emphasis: string[] = []
      for (const row of pageBlocks) for (const line of row.emphasis ?? []) if (emphasis.length < 10 && !emphasis.includes(line)) emphasis.push(line)
      blocks.push({ ref: `第 ${slide.index} 张幻灯片`, text, ...(emphasis.length ? { emphasis } : {}) })
    }
  }
  const images: StudyDocImage[] = []
  const found = extractZipImages(files, /^ppt\/media\//i)
  await addZipImages(found.files, input.itemDir, images, warnings, input.ocrScript, '幻灯片内图片')
  return { blocks, images }
}

async function parseText(input: ParseInput): Promise<{ blocks: StudyDocBlock[]; images: StudyDocImage[] }> {
  const raw = readFileSync(input.sourcePath, 'utf8').replace(/^\uFEFF/, '')
  const lines = raw.split(/\r?\n/)
  const blocks: StudyDocBlock[] = []
  let buffer: string[] = []
  let startLine = 1
  const flush = (): void => {
    const value = buffer.join('\n').trim()
    if (value) {
      const emphasis: string[] = []
      // Markdown 的 **加粗** / <mark> 也当成老师标注线索。
      const boldMatches = [...value.matchAll(/\*\*([^*\n]+)\*\*/g)].map((m) => m[1]!)
      for (const match of boldMatches) pushEmphasis(emphasis, '加粗', match)
      for (const match of value.matchAll(/<mark>([^<]+)<\/mark>/gi)) pushEmphasis(emphasis, '高亮', match[1]!)
      blocks.push({ ref: `第 ${startLine} 行`, text: value, ...(emphasis.length ? { emphasis } : {}) })
    }
    buffer = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (buffer.length === 0) startLine = i + 1
    buffer.push(line)
    const size = buffer.reduce((sum, row) => sum + row.length + 1, 0)
    if (line.trim() === '' || size >= 2000) {
      flush()
    }
  }
  flush()
  return { blocks, images: [] }
}

/* ── PDF ── */

interface PdfTextItem {
  str: string
  x: number
  y: number
  width: number
  height: number
  fontName: string
}

function normalizeRect(rect: number[]): [number, number, number, number] {
  const x1 = Number(rect[0]) || 0
  const y1 = Number(rect[1]) || 0
  const x2 = Number(rect[2]) || 0
  const y2 = Number(rect[3]) || 0
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]
}

function inRect(item: PdfTextItem, box: [number, number, number, number], pad = 2): boolean {
  const cx = item.x + item.width / 2
  const cy = item.y - item.height / 2
  return cx >= box[0] - pad && cx <= box[2] + pad && cy >= box[1] - pad && cy <= box[3] + pad
}

async function parsePdf(input: ParseInput, warnings: string[]): Promise<{ blocks: StudyDocBlock[]; images: StudyDocImage[] }> {
  const spec = 'pdfjs-dist/legacy/build/pdf.mjs'
  let pdfjs: any
  try {
    pdfjs = await import(spec)
  } catch (error) {
    throw new Error('PDF 解析组件没有装好：' + (error instanceof Error ? error.message : String(error)))
  }
  if (input.pdfWorkerPath && existsSync(input.pdfWorkerPath)) {
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(input.pdfWorkerPath).href
  }
  const data = new Uint8Array(readFileSync(input.sourcePath))
  let pdf: any
  try {
    pdf = await pdfjs.getDocument({
      data,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
    }).promise
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/password|encrypt/i.test(message)) throw new Error('这个 PDF 有密码保护，请先解除密码后再导入。')
    throw new Error('PDF 打开失败：' + message)
  }
  const blocks: StudyDocBlock[] = []
  let totalChars = 0
  let pageCount = 0
  try {
    pageCount = Number(pdf.numPages) || 0
    const limit = Math.min(pageCount, MAX_PDF_PAGES)
    if (pageCount > limit) warnings.push(`PDF 共 ${pageCount} 页，只分析前 ${limit} 页。`)
    for (let pageNo = 1; pageNo <= limit; pageNo++) {
      if (totalChars >= MAX_TEXT_CHARS) {
        warnings.push(`资料较长，只保留了前 ${totalChars} 字用于分析。`)
        break
      }
      const page = await pdf.getPage(pageNo)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items: PdfTextItem[] = []
      let text = ''
      for (const rawItem of content.items as Array<Record<string, unknown>>) {
        const str = typeof rawItem.str === 'string' ? rawItem.str : ''
        if (str.trim()) {
          const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0]
          const tx = pdfjs.Util.transform(viewport.transform, transform)
          const item: PdfTextItem = {
            str,
            x: Number(tx[4]) || 0,
            y: Number(tx[5]) || 0,
            width: Number(rawItem.width) || 0,
            height: Number(rawItem.height) || Math.abs(Number(tx[3]) || 10),
            fontName: String(rawItem.fontName || ''),
          }
          items.push(item)
          text += str
        }
        if (rawItem.hasEOL) text += '\n'
      }
      const pageText = clip(text.replace(/\n{3,}/g, '\n\n'), 12000)
      totalChars += pageText.length
      const emphasis: string[] = []
      for (const item of items) {
        if (/bold|black|heavy|semibold|demi/i.test(item.fontName)) pushEmphasis(emphasis, '加粗', item.str)
      }
      try {
        const annotations = (await page.getAnnotations({ intent: 'display' })) as Array<Record<string, unknown>>
        for (const annot of annotations) {
          if (emphasis.length >= MAX_PDF_HIGHLIGHT_SNIPPETS + 4) break
          const subtype = String(annot.subtype || '')
          let label = ''
          if (subtype === 'Highlight') label = '高亮'
          else if (subtype === 'Underline') label = '下划线'
          else if (subtype === 'Squiggly') label = '波浪线'
          else if (subtype === 'StrikeOut') label = '删除线'
          if (label) {
            const rect = Array.isArray(annot.rect) ? annot.rect : []
            let viewportRect: number[] = []
            try {
              viewportRect = viewport.convertToViewportRectangle(rect as number[])
            } catch {
              viewportRect = []
            }
            const box = normalizeRect(viewportRect)
            const matched = items.filter((item) => inRect(item, box)).map((item) => item.str).join('').trim()
            if (matched) {
              pushEmphasis(emphasis, label, matched)
            } else {
              const comment = clip(annot.contents || annot.title || '', 80)
              pushEmphasis(emphasis, label, comment || '本页有标记')
            }
            continue
          }
          if (annot.contents) pushEmphasis(emphasis, '批注', String(annot.contents))
        }
      } catch {
        /* 批注读取失败不影响正文 */
      }
      for (const line of pageText.split(/\n+/)) {
        if (/(重点|必考|考点|掌握|了解|熟悉|注意|易错|难点)/.test(line)) pushEmphasis(emphasis, '提示词', line)
      }
      blocks.push({ ref: `第 ${pageNo} 页`, text: pageText || '（本页没有可提取的文字）', ...(emphasis.length ? { emphasis } : {}) })
    }
  } finally {
    try {
      await pdf.destroy()
    } catch {
      /* 忽略清理失败 */
    }
  }
  if (totalChars < 20) {
    throw new Error('这个 PDF 没有可提取的文字（可能是扫描件）。可以先把页面截图或转成图片再导入。')
  }
  return { blocks, images: [] }
}

async function parseImage(input: ParseInput, warnings: string[]): Promise<{ blocks: StudyDocBlock[]; images: StudyDocImage[] }> {
  const normalized = normalizeStudyImage(input.sourcePath)
  const assetsDir = join(input.itemDir, 'assets')
  mkdirSync(assetsDir, { recursive: true })
  const rel = `assets/image-1${normalized.ext}`
  const target = join(input.itemDir, rel)
  writeFileSync(target, normalized.buffer)
  const ocrText = await runOcr(input.ocrScript, target)
  if (!ocrText) warnings.push('本机图片文字识别没有返回内容；如果当前模型不支持看图，结果可能会缺少细节。')
  const image: StudyDocImage = {
    ref: '图片 1',
    label: '图片 1',
    path: rel,
    mediaType: normalized.mediaType,
    ...(ocrText ? { ocrText } : {}),
  }
  return { blocks: [], images: [image] }
}

function capBlocks(blocks: StudyDocBlock[], warnings: string[]): StudyDocBlock[] {
  const out: StudyDocBlock[] = []
  let total = 0
  for (const block of blocks) {
    const remaining = MAX_TEXT_CHARS - total
    if (remaining <= 0) break
    const text = block.text.slice(0, remaining)
    const emphasis = (block.emphasis ?? []).map((line) => line.slice(0, 240)).slice(0, 10)
    out.push({ ref: block.ref, text, ...(emphasis.length ? { emphasis } : {}) })
    total += text.length
    if (text.length < block.text.length) {
      warnings.push(`资料较长，只保留了前 ${MAX_TEXT_CHARS} 字用于分析。`)
      break
    }
  }
  return out
}

export async function parseStudySource(input: ParseInput): Promise<StudyDocument> {
  const warnings: string[] = []
  let parsed: { blocks: StudyDocBlock[]; images: StudyDocImage[] }
  switch (input.kind) {
    case 'image':
      parsed = await parseImage(input, warnings)
      break
    case 'pdf':
      parsed = await parsePdf(input, warnings)
      break
    case 'docx':
      parsed = await parseDocx(input, warnings)
      break
    case 'pptx':
      parsed = await parsePptx(input, warnings)
      break
    case 'text':
      parsed = await parseText(input)
      break
    default:
      throw new Error('未知的资料类型')
  }
  const blocks = capBlocks(parsed.blocks, warnings)
  const text = blocks.map((block) => `[${block.ref}]\n${block.text}`).join('\n\n')
  const document: StudyDocument = {
    version: 1,
    id: input.id,
    title: input.title,
    fileName: input.fileName,
    kind: input.kind,
    subject: input.subject,
    createdAt: Date.now(),
    text,
    blocks,
    images: parsed.images,
    warnings: [...new Set(warnings)].slice(0, 12),
  }
  if (blocks.every((block) => !block.text.trim()) && parsed.images.length === 0) {
    throw new Error(input.kind === 'text' || input.kind === 'docx' || input.kind === 'pptx'
      ? '没有从文件里识别出可整理的文字或图片。'
      : '没有从资料里识别出可整理的文字或图片。')
  }
  if (text.length === 0 && parsed.images.length === 0) throw new Error('没有识别到可整理的内容。')
  return document
}
