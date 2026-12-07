import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 从当前文件位置向上找工作区根（含 知识地图/ 或 HANDOVER.md 标记的目录）。 */
function findWorkspaceRoot(start: string): string {
  let dir = start
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, '知识地图')) || existsSync(join(dir, 'HANDOVER.md'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // 兜底：backend/lesson-assistant 上溯两级
  return resolve(start, '..', '..', '..', '..')
}

const here = dirname(fileURLToPath(import.meta.url))
export const workspaceRoot = process.env.COURSE_WORKSPACE ?? findWorkspaceRoot(here)

export const paths = {
  workspace: workspaceRoot,
  outputDir: join(workspaceRoot, '知识地图'),
  manualsDir: join(workspaceRoot, '知识地图', '.state', 'manuals'),
  statePath: join(workspaceRoot, '知识地图', '.state', 'state.json'),
  pollLog: join(workspaceRoot, '知识地图', '.state', 'poll.log'),
  notesDir: join(workspaceRoot, '笔记中心'),
  stateDir: join(workspaceRoot, '.state'),
  ledgerPath: join(workspaceRoot, '.state', 'delivered.json'),
  controlPath: join(workspaceRoot, '.state', 'app-control.json'),
  enginePath: join(workspaceRoot, '.state', 'engine.json'),
  deliveryLog: join(workspaceRoot, '.state', 'delivery.log'),
  importJobPath: join(workspaceRoot, '.state', 'import-job.json'),
  importStatusPath: join(workspaceRoot, '.state', 'import-status.json'),
  foregroundScript: join(workspaceRoot, 'scripts', 'poll-fg.ps1'),
  foregroundOut: join(workspaceRoot, '.state', 'foreground.txt'),
  frontendDist: join(workspaceRoot, 'frontend', 'lesson-assistant', 'dist'),
  // 新环境 GUI 在 3080；exe 路径可被环境变量覆盖
  dshGui: process.env.DSH_GUI ?? 'http://127.0.0.1:3080',
  dshExe: process.env.DSH_EXE ?? 'D:\\Deepseek 2026\\Deepseek Harness\\DSH Desktop\\DSH Desktop.exe',
}

export const DEFAULTS_CONTROL = {
  version: 1,
  updatedAt: 0,
  enabled: true,
  pollIntervalMs: 15000,
  stablePolls: 2,
  bridgePollMs: 8000,
  deliverEnabled: true,
  serialization: true,
  requests: [] as unknown[],
}
