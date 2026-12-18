import { build } from 'esbuild'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHARED = resolve(ROOT, 'src/shared')
const OUT = resolve(ROOT, 'plugin/dsh-course-notes/shared')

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
