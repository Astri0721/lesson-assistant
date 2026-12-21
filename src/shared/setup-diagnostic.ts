import type { DshEnvStatus } from './api-types'

// 仅复制结构化字段，避免原始日志中的个人路径和会话内容。
export function setupDiagnostic(env: DshEnvStatus): string {
  const version = (value?: string) => value && /^v?\d+(?:\.\d+){1,3}$/.test(value) ? value : '-'
  return [
    `课程助手 ${version(env.build?.version)} · ${env.build?.mode ?? '未知版本'}`,
    `DSH 命令${env.cli ? '正常' : '缺失'} · 配置目录${env.profileExists ? '存在' : '缺失'}`,
    ...env.plugins.map((p) => [
      p.id, `已装 ${version(p.version)} / 内置 ${version(p.availableVersion)}`,
      p.configured ? '已配置' : '未配置',
      p.missingFiles.length ? '内置缺失或无效 ' + p.missingFiles.join(', ') : '',
      p.installedMissing.length ? '已装缺失或无效 ' + p.installedMissing.join(', ') : '',
      p.temporaryLink ? '临时目录链接' : '',
    ].filter(Boolean).join(' · ')),
    env.pdfWorkerMissing ? '缺少 pdf.worker.mjs' : 'PDF worker 正常',
  ].join('\n')
}
