import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { buildPaths, defaultSettings } from '../src/main/paths'
import {
  createWorkspaceBackup,
  describeBackupManifest,
  inspectWorkspaceBackup,
  restoreWorkspaceBackup,
} from '../src/main/backup'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'lesson-backup-'))
  tempDirs.push(root)
  const settings = defaultSettings(join(root, 'workspace'))
  const paths = buildPaths(join(root, 'userData'), settings, {
    foregroundScript: join(root, 'poll-fg.ps1'),
    pluginSourceDir: join(root, 'plugin'),
  })
  mkdirSync(join(paths.outputDir, '学科A'), { recursive: true })
  mkdirSync(join(paths.outputDir, '.state', 'manuals'), { recursive: true })
  mkdirSync(join(paths.notesDir, '学科A'), { recursive: true })
  mkdirSync(join(paths.studyDir, 'items', 'item1'), { recursive: true })
  mkdirSync(join(paths.studyDir, 'jobs'), { recursive: true })
  writeFileSync(join(paths.outputDir, '学科A', '第1集.docx'), 'docx-a')
  writeFileSync(join(paths.outputDir, '.state', 'state.json'), '{"runtime":true}')
  writeFileSync(join(paths.outputDir, '.state', 'manuals', '第1集.json'), '{"manual":true}')
  writeFileSync(join(paths.notesDir, '学科A', '第1集.md'), '# note')
  writeFileSync(join(paths.studyDir, 'items', 'item1', 'meta.json'), '{"id":"item1"}')
  writeFileSync(join(paths.studyDir, 'items', 'item1', 'result.json'), '{"summary":"hi"}')
  writeFileSync(join(paths.studyDir, 'jobs', 'job1.json'), '{"id":"job1"}')
  writeFileSync(join(paths.studyDir, 'plugin-state.json'), '{"ts":1}')
  writeFileSync(join(paths.studyDir, 'plugin.log'), 'log')
  return { root, paths, zip: join(root, 'backup.zip') }
}

describe('workspace backup', () => {
  it('packs user data, excludes runtime state, and restores with a safety backup', () => {
    const { root, paths, zip } = fixture()
    const manifest = createWorkspaceBackup(paths, zip, '0.6.0-test')
    expect(manifest.format).toBe('lesson-assistant-backup')
    expect(manifest.appVersion).toBe('0.6.0-test')
    expect(manifest.counts.output.files).toBe(2)
    expect(manifest.counts.notes.files).toBe(1)
    expect(manifest.counts.study.files).toBe(2)
    expect(manifest.totalFiles).toBe(5)
    expect(describeBackupManifest(manifest)).toContain('复习资料 2 个文件')

    const inspected = inspectWorkspaceBackup(zip)
    expect(inspected.manifest.totalFiles).toBe(5)

    writeFileSync(join(paths.notesDir, '学科A', '新增.md'), '# extra')
    rmSync(join(paths.outputDir, '学科A', '第1集.docx'))
    const outcome = restoreWorkspaceBackup(paths, zip, '0.6.0-test')
    expect(outcome.manifest.totalFiles).toBe(5)
    expect(existsSync(join(paths.outputDir, '学科A', '第1集.docx'))).toBe(true)
    expect(existsSync(join(paths.outputDir, '.state', 'state.json'))).toBe(false)
    expect(existsSync(join(paths.outputDir, '.state', 'manuals', '第1集.json'))).toBe(true)
    expect(readFileSync(join(paths.notesDir, '学科A', '第1集.md'), 'utf8')).toBe('# note')
    expect(existsSync(join(paths.notesDir, '学科A', '新增.md'))).toBe(false)
    expect(existsSync(join(paths.studyDir, 'jobs', 'job1.json'))).toBe(false)
    expect(outcome.safetyBackup).toBeTruthy()
    expect(existsSync(outcome.safetyBackup!)).toBe(true)
    expect(inspectWorkspaceBackup(outcome.safetyBackup!).manifest.totalFiles).toBeGreaterThan(0)
    expect(existsSync(join(root, 'workspace'))).toBe(true)
  })

  it('rejects invalid zips and archive path traversal', () => {
    const { root, paths } = fixture()
    const broken = join(root, 'broken.zip')
    writeFileSync(broken, 'not a zip')
    expect(() => inspectWorkspaceBackup(broken)).toThrow('zip')

    const evil = join(root, 'evil.zip')
    const manifest = {
      format: 'lesson-assistant-backup',
      version: 1,
      createdAt: new Date().toISOString(),
      appVersion: 'test',
      counts: { output: { files: 0, bytes: 0 }, notes: { files: 1, bytes: 1 }, study: { files: 0, bytes: 0 } },
      totalFiles: 1,
      totalBytes: 1,
    }
    writeFileSync(
      evil,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'data/notes/../escape.txt': strToU8('bad'),
      }),
    )
    expect(() => restoreWorkspaceBackup(paths, evil, 'test')).toThrow('非法路径')
  })
})
