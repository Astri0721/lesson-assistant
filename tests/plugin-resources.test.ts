import { afterEach, describe, expect, it, vi } from 'vitest'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DshManager, desktopCommand, desktopProfileDir, windowsDshEntry } from '../src/main/dsh'
import { SetupController } from '../src/main/setup'
import { buildPaths, defaultSettings } from '../src/main/paths'
import { checkBundle, pdfWorker } from '../src/main/plugin-files.mjs'
import { setupDiagnostic } from '../src/shared/setup-diagnostic'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'lesson-p0-'))
  roots.push(root)
  const profile = join(root, 'profile')
  const modules = join(profile, 'node_modules')
  const source = join(root, 'resources', 'dsh-plugins')
  const study = join(source, 'dsh-study-notes')
  mkdirSync(modules, { recursive: true })
  writeFileSync(join(profile, 'cordis.patch.yml'), '# keep\n[]\n')
  for (const id of ['dsh-course-notes', 'dsh-study-notes', 'dsh-video-coursemap', 'dsh-memory-evolve']) {
    const dir = join(source, id)
    cpSync(join('plugin', id), dir, { recursive: true })
    if (id !== 'dsh-study-notes') cpSync(dir, join(modules, id), { recursive: true })
  }
  // PDF worker 是构建生成物，测试只检查存在性。
  mkdirSync(join(study, 'build'), { recursive: true })
  writeFileSync(join(study, pdfWorker), '// test worker')
  const bin = join(root, 'local data', 'pnpm', 'bin')
  mkdirSync(bin, { recursive: true })
  const cli = join(bin, 'dsh.cmd')
  writeFileSync(join(bin, 'dsh'), '#!/bin/sh\nexit 1\n')
  writeFileSync(cli, [
    '@echo off', 'if "%~1"=="--version" exit /b 0', 'set "spec=%~5"', 'set "dir=%spec:~5%"',
    'for %%I in ("%dir%") do set "id=%%~nxI"',
    'mklink /J "node_modules\\%id%" "%dir%"', 'exit /b %errorlevel%', '',
  ].join('\r\n'))
  vi.stubEnv('DSH_PROFILE_DIR', profile)
  const settings = { ...defaultSettings(root), dshCli: cli, dshExe: cli }
  const paths = buildPaths(join(root, 'user data'), settings, {
    build: { mode: '便携版', version: '0.6.0' },
    foregroundScript: '', pluginSourceDir: join(source, 'dsh-course-notes'),
    coursemapSourceDir: join(source, 'dsh-video-coursemap'),
    memoryEvolveSourceDir: join(source, 'dsh-memory-evolve'),
    studyPluginSourceDir: study, pdfWorkerPath: join(study, pdfWorker),
  })
  const dsh = new DshManager(settings, paths)
  const setup = new SetupController({ dsh, getPaths: () => paths, logApp: () => {} })
  return { dsh, setup, source, study, profile, modules, paths, cli, bin, root }
}

describe('packaged plugin checks', () => {
  it.each(['shared/study-core.mjs', 'cordis.patch.yml', 'lib/index.js', pdfWorker])('reports missing %s', async (file) => {
    const { source, study, dsh } = fixture()
    checkBundle(source)
    rmSync(join(study, file))
    expect(() => checkBundle(source)).toThrow(file.split('/').pop())
    const report = setupDiagnostic(dsh.status())
    expect(report).toContain('DSH 命令已找到（.cmd）')
    expect(report).toContain(file.split('/').pop())
    expect(report).not.toContain('lesson-p0-')
    if (file === pdfWorker) {
      expect(dsh.status().plugins.find(p => p.key === 'study-notes')?.missingFiles).toEqual([])
      return
    }
    const result = await dsh.installMissing()
    expect(result.ok).toBe(false)
    expect(result.message).toContain(file)
    expect(result.message).not.toContain('pnpm')
    expect(result.logs.join('\n')).toContain(study)
  })

  it('keeps the profile intact if the whole resource tree is missing', async () => {
    const { source, setup, profile } = fixture()
    renameSync(source, source + '-gone')
    expect((await setup.run(true)).message).toContain('dsh-plugins')
    expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe('# keep\n[]\n')
  })

  it('detects an outdated bridge and a temporary study link before repair', () => {
    const { dsh, modules, study } = fixture()
    writeFileSync(join(modules, 'dsh-course-notes', 'package.json'), JSON.stringify({
      name: 'dsh-course-notes', version: '0.4.0',
    }))
    symlinkSync(study, join(modules, 'dsh-study-notes'), 'junction')
    const { plugins } = dsh.status()
    expect(plugins.find(p => p.key === 'course-notes')?.updateAvailable).toBe(true)
    expect(plugins.find(p => p.key === 'study-notes')?.temporaryLink).toBe(true)
  })

  it('ignores POSIX launchers, unrelated extensions and directories', () => {
    const { bin, cli } = fixture()
    const bare = join(bin, 'dsh')
    expect(windowsDshEntry(bare)).toBe(cli)
    renameSync(cli, bare + '.txt')
    mkdirSync(cli)
    expect(windowsDshEntry(bare)).toBeNull()
    expect(windowsDshEntry(bare + '.txt')).toBeNull()
    writeFileSync(bare + '.ps1', 'exit 0')
    expect(windowsDshEntry(bare)).toBe(bare + '.ps1')
  })

  it.runIf(process.platform === 'win32')('detects the Desktop bundled command and desktop profile', () => {
    const { root, paths } = fixture()
    const exe = join(root, 'DeepSeek Harness', 'DeepSeek Harness.exe')
    const command = join(root, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
    mkdirSync(dirname(command), { recursive: true })
    writeFileSync(exe, 'MZ')
    writeFileSync(command, '@echo off\r\nexit /b 0\r\n')
    vi.stubEnv('DSH_HOME', join(root, '.dsh'))
    mkdirSync(desktopProfileDir(), { recursive: true })
    writeFileSync(join(desktopProfileDir(), 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
    const settings = { ...defaultSettings(root), dshMode: 'desktop' as const, dshExe: exe }
    const manager = new DshManager(settings, paths)
    expect(desktopCommand(exe)).toBe(command)
    expect(manager.status().mode).toBe('desktop')
    expect(manager.status().profile).toBe('desktop')
    expect(manager.status().profileDir).toBe(desktopProfileDir())
  })

  it.runIf(process.platform === 'win32')('resolves saved bare paths and respects explicit Windows entries', () => {
    const { dsh, bin, cli } = fixture()
    const ps1 = join(bin, 'dsh.ps1')
    writeFileSync(ps1, 'exit 0')
    vi.stubEnv('DSH_CLI', ps1)
    dsh.settings.dshCli = `"${join(bin, 'dsh')}"`
    expect(dsh.cli()).toBe(cli)
    dsh.settings.dshCli = ''
    dsh.refreshDetection()
    expect(dsh.cli()).toBe(ps1)
  })

  it.runIf(process.platform === 'win32')('finds custom PNPM_HOME/bin and falls back to PATH', () => {
    const { dsh, bin, root, cli } = fixture()
    dsh.settings.dshCli = ''
    vi.stubEnv('DSH_CLI', '')
    vi.stubEnv('LOCALAPPDATA', root)
    vi.stubEnv('APPDATA', root)
    vi.stubEnv('PNPM_HOME', join(root, 'local data', 'pnpm'))
    vi.stubEnv('PATH', join(process.env.SystemRoot!, 'System32'))
    expect(dsh.cli()).toBe(cli)
    vi.stubEnv('PNPM_HOME', '')
    vi.stubEnv('PATH', bin + ';' + process.env.PATH)
    dsh.refreshDetection()
    expect(dsh.cli()).toBe(cli)
  })

  it.runIf(process.platform === 'win32')('reports ENOENT and re-detects the command on manual retry', async () => {
    const { setup, dsh, bin, cli } = fixture()
    const exe = join(bin, 'dsh.exe')
    writeFileSync(exe, 'placeholder')
    dsh.settings.dshCli = exe
    expect(dsh.cli()).toBe(exe)
    rmSync(exe)
    const failure = await setup.run(true)
    expect(failure.message).toContain('找不到命令或工作目录')
    expect(failure.logs.join('\n')).toContain('ENOENT')
    vi.stubEnv('DSH_CLI', cli)
    const retry = await setup.run(false)
    expect(retry.ok, retry.logs.join('\n')).toBe(true)
    expect(dsh.cli()).toBe(cli)
  }, 15000)

  it.runIf(process.platform === 'win32')('stops before installation when the command cannot run', async () => {
    const { setup, cli, profile } = fixture()
    writeFileSync(cli, '@echo off\r\nexit /b 23\r\n')
    const result = await setup.run(false)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('检查 DSH 命令失败（退出码 23）')
    expect(result.logs.join('\n')).not.toContain(' add link:')
    expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe('# keep\n[]\n')
  })

  it.runIf(process.platform === 'win32')('auto-detects pnpm/bin/dsh.cmd and recovers 3/4 once across cleanup', async () => {
    const { source, study, setup, modules, dsh, paths, root, cli } = fixture()
    dsh.settings.dshCli = ''
    vi.stubEnv('DSH_CLI', '')
    vi.stubEnv('PNPM_HOME', '')
    vi.stubEnv('LOCALAPPDATA', join(root, 'local data'))
    expect(dsh.cli()).toBe(cli)
    const core = join(study, 'shared', 'study-core.mjs')
    renameSync(core, core + '.bak')
    expect((await setup.run(true)).ok).toBe(false)
    renameSync(core + '.bak', core)
    const install = vi.spyOn(dsh, 'installMissing')
    const results = await Promise.all(Array.from({ length: 5 }, () => setup.run(false)))
    expect(install).toHaveBeenCalledTimes(1)
    expect(results[0].ok, results[0].logs.join('\n')).toBe(true)
    expect(setup.getState().phase).toBe('done')
    expect(dsh.status().plugins.every(p => p.installed && p.configured)).toBe(true)
    expect((await setup.run(false)).logs.join('\n')).not.toContain(' add link:')
    const linked = join(modules, 'dsh-study-notes')
    expect(realpathSync(linked)).toContain(paths.userDataDir)
    renameSync(source, source + '-gone')
    expect(readFileSync(join(linked, 'shared', 'study-core.mjs')).length).toBeGreaterThan(0)
  }, 15000)
})
