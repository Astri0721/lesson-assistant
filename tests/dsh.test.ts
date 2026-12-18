import { describe, expect, it, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { buildPaths, defaultSettings } from '../src/main/paths'
import { DshManager, patchHasConfig, patchHasInsert } from '../src/main/dsh'

const tempDirs: string[] = []
const previousProfileDir = process.env.DSH_PROFILE_DIR

afterEach(() => {
  process.env.DSH_PROFILE_DIR = previousProfileDir
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('DshManager.ensureProfileConfig', () => {
  it('detects legacy manual insert rows', () => {
    const text = "- insert:\n    - id: 'dsh-video-coursemap'\n      name: dsh-video-coursemap\n"
    expect(patchHasInsert(text, 'dsh-video-coursemap')).toBe(true)
    expect(patchHasInsert(text, 'dsh-memory-evolve')).toBe(false)
  })

  it('detects top-level config rows', () => {
    const text = "- id: 'dsh-memory-evolve'\n  config:\n    sessionEnabled: true\n"
    expect(patchHasConfig(text, 'dsh-memory-evolve')).toBe(true)
    expect(patchHasConfig(text, 'dsh-video-coursemap')).toBe(false)
  })

  it('removes legacy manual inserts and injects workspace config paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-test-'))
    tempDirs.push(root)
    const profileDir = join(root, 'profile')
    mkdirSync(profileDir, { recursive: true })
    process.env.DSH_PROFILE_DIR = profileDir
    const patch = [
      '- insert:',
      '    - id: dsh-video-coursemap',
      '      name: dsh-video-coursemap',
      '- insert:',
      '    - id: dsh-memory-evolve',
      '      name: dsh-memory-evolve',
      '- id: dsh-video-coursemap',
      '  name: dsh-video-coursemap',
      '  config:',
      '    outputDir: old',
      '',
    ].join('\n')
    writeFileSync(join(profileDir, 'cordis.patch.yml'), patch, 'utf8')
    const settings = defaultSettings(root)
    const paths = buildPaths(join(root, 'userData'), settings, {
      foregroundScript: join(root, 'poll-fg.ps1'),
      pluginSourceDir: join(root, 'plugin'),
    })
    const manager = new DshManager(settings, paths)
    const result = manager.ensureProfileConfig()
    expect(result.ok).toBe(true)

    const parsed = parse(readFileSync(join(profileDir, 'cordis.patch.yml'), 'utf8')) as any[]
    const inserts = parsed.filter((row) => Array.isArray(row.insert))
    expect(inserts).toHaveLength(0)
    const coursemap = parsed.find((row) => row.id === 'dsh-video-coursemap')
    expect(coursemap.config.outputDir).toBe(paths.outputDir)
    const memory = parsed.find((row) => row.id === 'dsh-memory-evolve')
    expect(memory.config.sessionEnabled).toBe(true)
    const bridge = parsed.find((row) => row.id === 'dsh-course-notes')
    expect(bridge.config).toMatchObject({
      manualsDir: paths.manualsDir,
      notesDir: paths.notesDir,
      stateDir: paths.stateDir,
      deliverCwd: paths.workspace,
      outputDir: paths.outputDir,
    })
    const after = manager.ensureProfileConfig()
    expect(after.ok).toBe(true)
    expect(after.message).toContain('已是最新')
    const status = manager.status()
    expect(status.plugins.every((p) => p.configured)).toBe(true)
  })

  it('reports a missing profile patch file instead of creating one', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-test-'))
    tempDirs.push(root)
    const profileDir = join(root, 'profile')
    mkdirSync(profileDir)
    process.env.DSH_PROFILE_DIR = profileDir
    const settings = defaultSettings(root)
    const paths = buildPaths(join(root, 'userData'), settings, {
      foregroundScript: join(root, 'poll-fg.ps1'),
      pluginSourceDir: join(root, 'plugin'),
    })
    const result = new DshManager(settings, paths).ensureProfileConfig()
    expect(result.ok).toBe(false)
    expect(result.message).toContain('cordis.patch.yml')
  })

  it('preserves YAML comments and creates a backup before rewriting', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-test-'))
    tempDirs.push(root)
    const profileDir = join(root, 'profile')
    mkdirSync(profileDir)
    process.env.DSH_PROFILE_DIR = profileDir
    const patch = [
      '# 顶部注释：DSH 插件配置',
      '# 另一行注释',
      '- id: dsh-memory-evolve',
      '  name: dsh-memory-evolve',
      '  # 会话编排配置',
      '  config:',
      '    sessionEnabled: false # 默认关闭，需要打开',
      '    keepMe: 42',
      '',
    ].join('\n')
    const file = join(profileDir, 'cordis.patch.yml')
    writeFileSync(file, patch, 'utf8')
    const settings = defaultSettings(root)
    const paths = buildPaths(join(root, 'userData'), settings, {
      foregroundScript: join(root, 'poll-fg.ps1'),
      pluginSourceDir: join(root, 'plugin'),
    })
    const manager = new DshManager(settings, paths)
    const result = manager.ensureProfileConfig()
    expect(result.ok).toBe(true)
    expect(result.changed).toBe(true)
    expect(result.backup).toBeTruthy()
    expect(readFileSync(result.backup!, 'utf8')).toBe(patch)
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('# 顶部注释：DSH 插件配置')
    expect(text).toContain('# 另一行注释')
    expect(text).toContain('# 会话编排配置')
    expect(text).toContain('sessionEnabled: true')
    expect(text).toContain('keepMe: 42')
    const parsed = parse(text) as any[]
    expect(parsed.find((row) => row.id === 'dsh-memory-evolve').config.keepMe).toBe(42)
  })

  it('refuses to rewrite a non-list cordis.patch.yml', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-test-'))
    tempDirs.push(root)
    const profileDir = join(root, 'profile')
    mkdirSync(profileDir)
    process.env.DSH_PROFILE_DIR = profileDir
    writeFileSync(join(profileDir, 'cordis.patch.yml'), 'plugins:\n  dsh-memory-evolve: {}\n', 'utf8')
    const settings = defaultSettings(root)
    const paths = buildPaths(join(root, 'userData'), settings, {
      foregroundScript: join(root, 'poll-fg.ps1'),
      pluginSourceDir: join(root, 'plugin'),
    })
    const result = new DshManager(settings, paths).ensureProfileConfig()
    expect(result.ok).toBe(false)
    expect(result.message).toContain('顶层不是 YAML 列表')
  })
})
