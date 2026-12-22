import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const extras = {
  'dsh-video-coursemap': [],
  'dsh-memory-evolve': ['lib/client.js'],
  'dsh-course-notes': ['shared/notes-core.mjs', 'shared/bili.mjs', 'shared/highlight.mjs'],
  'dsh-study-notes': ['shared/study-core.mjs'],
}

export const pdfWorker = 'build/pdf.worker.mjs'

export function hasFile(file) {
  try {
    const stat = statSync(file, { throwIfNoEntry: false })
    return Boolean(stat?.isFile() && stat.size)
  } catch {
    return false
  }
}

export function missingPluginFiles(dir, name) {
  return ['package.json', 'lib/index.js', 'cordis.patch.yml', ...extras[name]].filter((file) => {
    try {
      if (!dir || !hasFile(join(dir, file))) return true
      if (file !== 'package.json') return false
      const pkg = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      return pkg.name !== name || typeof pkg.version !== 'string' || !pkg.version
    } catch {
      return true
    }
  })
}

export function checkBundle(root) {
  const missing = Object.keys(extras).flatMap((id) =>
    missingPluginFiles(join(root, id), id).map((file) => join(id, file)),
  )
  if (!hasFile(join(root, 'dsh-study-notes', pdfWorker))) missing.push(join('dsh-study-notes', pdfWorker))
  if (missing.length) throw new Error(`插件资源缺失或无效，停止打包（${root}）\n${missing.join('\n')}`)
}
