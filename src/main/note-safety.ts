import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, sep, isAbsolute } from 'node:path'
import type { AppPaths } from './paths'

// Keep raw Markdown outside the workspace. Never prune a version on an empty scan.
export async function snapshotNotes(paths: Pick<AppPaths, 'userDataDir' | 'notesDir' | 'ledgerPath'>) {
  const key = createHash('sha256').update(paths.notesDir).digest('hex').slice(0, 16)
  const root = join(paths.userDataDir, 'backups', 'markdown', key)
  const inside = relative(paths.notesDir, root)
  if (!isAbsolute(inside) && inside.split(sep)[0] !== '..') throw new Error('备份目录不能位于笔记中心内')
  let count = 0
  async function visit(dir: string, dest: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name)
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        await visit(file, join(dest, entry.name))
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const data = await readFile(file)
        const hash = createHash('sha256').update(data).digest('hex').slice(0, 16)
        const version = join(dest, hash)
        const copy = join(version, entry.name)
        await mkdir(version, { recursive: true })
        try {
          await writeFile(copy, data, { flag: 'wx' })
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await readFile(copy)).equals(data)) throw error
        }
        count++
      }
    }
  }
  await visit(paths.notesDir, root)
  if (!count) {
    const ledger = existsSync(paths.ledgerPath) ? JSON.parse(await readFile(paths.ledgerPath, 'utf8')) : {}
    if (existsSync(root) || Object.keys(ledger?.notes ?? {}).length) {
      throw new Error('笔记中心未找到 Markdown，但有历史备份或投递记录。请核对工作区和 Obsidian 仓库路径。')
    }
  }
  return { count, root }
}
