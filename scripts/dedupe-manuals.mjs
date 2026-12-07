#!/usr/bin/env node
/**
 * dedupe-manuals.mjs — 清理学科手册里被重复追加的知识笔记块
 *
 * 背景：dsh-video-coursemap 2.0 的 processTitle() 里，convertSubject()（Markdown → Word）
 * 抛错发生在 appendVideo() 之后、saveState() 之前。Word 转换因缺 python-docx 长期失败时，
 * 同一个视频会被反复追加（实测「Hello CTF…」重复 32 次）。修好 python-docx 后不再新增，
 * 但历史重复需要本脚本清理一次。
 *
 * 用法：
 *   node scripts/dedupe-manuals.mjs                  # 只报告（dry-run）
 *   node scripts/dedupe-manuals.mjs --apply          # 备份后真正改写
 *   node scripts/dedupe-manuals.mjs --manuals <dir>  # 指定手册目录（默认 知识地图/.state/manuals）
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i === -1 || i === process.argv.length - 1 ? fallback : process.argv[i + 1]
}
const APPLY = process.argv.includes('--apply')
const MANUALS = resolve(arg('--manuals', join(ROOT, '知识地图', '.state', 'manuals')))

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** 切块：首块是文件头（# 学科 学习手册 + 学科总览），其余是每节课一段。 */
function splitParts(text) {
  const parts = String(text).split(/\n\n---\n\n/)
  const header = []
  const notes = []
  for (const piece of parts) {
    const t = piece.replace(/^\s+/, '').replace(/\s+$/, '')
    if (t === '') continue
    if (t.slice(0, 3) === '## ') {
      notes.push(t)
    } else if (notes.length > 0) {
      notes[notes.length - 1] = notes[notes.length - 1] + '\n\n---\n\n' + t
    } else {
      header.push(t)
    }
  }
  return { header: header.join('\n\n---\n\n'), notes }
}

function titleOf(block) {
  const line = block.split('\n')[0].replace(/^##\s*/, '').trim()
  return line
}

function main() {
  if (!existsSync(MANUALS)) {
    console.error('手册目录不存在：' + MANUALS)
    process.exit(2)
  }
  const files = readdirSync(MANUALS).filter((f) => f.toLowerCase().endsWith('.md') && f !== 'index.md')
  if (files.length === 0) {
    console.log('没有需要处理的手册（目录：' + MANUALS + '）')
    return
  }
  const backupDir = join(dirname(MANUALS), 'manuals-backup-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14))
  let totalBefore = 0
  let totalAfter = 0
  const report = []

  for (const file of files) {
    const full = join(MANUALS, file)
    const text = readFileSync(full, 'utf8')
    const { header, notes } = splitParts(text)
    // 去重键 = 归一化标题：coursemap 对同一个视频重新处理时会重新生成笔记
    // （同标题、不同措辞、不同哈希），所以按内容哈希识别不出重复，必须按标题合并。
    // 合并策略：保留**内容最长**的那一份（通常信息最完整），并列时保留后生成的。
    const byTitle = new Map()
    for (const block of notes) {
      const title = titleOf(block)
      const key = title.replace(/\s+/g, ' ').trim().toLowerCase()
      const prev = byTitle.get(key)
      if (prev === undefined) {
        byTitle.set(key, { title, block, count: 1 })
        continue
      }
      prev.count += 1
      if (block.length >= prev.block.length) prev.block = block
    }
    const kept = [...byTitle.values()].map((v) => v.block)
    const dropped = [...byTitle.values()].filter((v) => v.count > 1).map((v) => [v.title, v.count])
    totalBefore += notes.length
    totalAfter += kept.length
    const removed = notes.length - kept.length
    report.push({ file, before: notes.length, after: kept.length, removed, dropped })

    if (APPLY && removed > 0) {
      const body = [header].concat(kept).filter((s) => s !== '').join('\n\n---\n\n') + '\n'
      if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true })
      writeFileSync(join(backupDir, file), text, 'utf8')
      writeFileSync(full, body, 'utf8')
    }
  }

  console.log('手册目录：' + MANUALS)
  console.log(APPLY ? '模式：APPLY（已备份并改写）' : '模式：DRY-RUN（只报告，加 --apply 才改写）')
  for (const r of report) {
    const dupText = r.dropped.length === 0 ? '' : '  合并：' + r.dropped.map(([t, n]) => '「' + t + '」x' + n).join('、')
    console.log('- ' + r.file + '：笔记块 ' + r.before + ' → ' + r.after + '（删除 ' + r.removed + '）' + dupText)
  }
  console.log('合计：' + totalBefore + ' → ' + totalAfter + '（删除 ' + (totalBefore - totalAfter) + ' 个重复块）')
  if (APPLY && totalBefore !== totalAfter) console.log('备份目录：' + backupDir)
  if (!APPLY && totalBefore !== totalAfter) console.log('确认无误后执行：node scripts/dedupe-manuals.mjs --apply')
}

main()
