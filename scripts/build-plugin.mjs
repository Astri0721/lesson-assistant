import { build } from 'esbuild'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHARED = resolve(ROOT, 'src/shared')
const OUT = resolve(ROOT, 'plugin/dsh-course-notes/shared')
const STUDY_OUT = resolve(ROOT, 'plugin/dsh-study-notes/shared')
const STUDY_BUILD = resolve(ROOT, 'plugin/dsh-study-notes/build')

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

for (const name of ['notes-core', 'bili', 'highlight']) {
  await build({
    entryPoints: [resolve(SHARED, `${name}.mjs`)],
    outfile: resolve(OUT, `${name}.mjs`),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    legalComments: 'none',
    logLevel: 'info',
  })
}

console.log('插件内置共享模块已生成：', OUT)

rmSync(STUDY_OUT, { recursive: true, force: true })
mkdirSync(STUDY_OUT, { recursive: true })
mkdirSync(STUDY_BUILD, { recursive: true })

for (const name of ['study-core']) {
  await build({
    entryPoints: [resolve(SHARED, `${name}.mjs`)],
    outfile: resolve(STUDY_OUT, `${name}.mjs`),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    legalComments: 'none',
    logLevel: 'info',
  })
}

// pdf.js 需要一个独立的 worker 文件，不能打进主进程 bundle。
const pdfWorker = resolve(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')
if (existsSync(pdfWorker)) {
  copyFileSync(pdfWorker, resolve(STUDY_BUILD, 'pdf.worker.mjs'))
} else {
  throw new Error('找不到 pdfjs-dist worker：' + pdfWorker)
}

console.log('复习资料插件资源已生成：', STUDY_OUT)
