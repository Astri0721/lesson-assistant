import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { paths } from './paths.js'

const MODULES = {
  notes: 'notes-core.mjs',
  bili: 'bili.mjs',
  highlight: 'highlight.mjs',
} as const

export type SharedModule = keyof typeof MODULES

/** 动态加载工作区 shared/*.mjs（纯 ESM），返回其命名导出。 */
export async function loadShared<T = Record<string, unknown>>(name: SharedModule): Promise<T> {
  const url = pathToFileURL(join(paths.workspace, 'shared', MODULES[name])).href
  return (await import(url)) as T
}
