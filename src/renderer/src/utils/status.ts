export type StatusTone = 'ok' | 'warn' | 'err' | 'info' | 'muted'

export interface StatusInfo {
  label: string
  tone: StatusTone
}

export function noteStatusInfo(note: { status: string; queued?: boolean }): StatusInfo {
  if (note.queued && note.status !== 'delivered') return { label: '排队投递中', tone: 'info' }
  switch (note.status) {
    case 'delivered':
      return { label: '已投递', tone: 'ok' }
    case 'failed':
      return { label: '投递失败', tone: 'err' }
    case 'gaveup':
      return { label: '已放弃', tone: 'warn' }
    case 'baseline':
      return { label: '基线', tone: 'info' }
    case 'pending':
      return { label: '待投递', tone: 'muted' }
    default:
      return { label: note.status || '未知', tone: 'muted' }
  }
}

export function engineStateInfo(state: string): StatusInfo {
  switch (state) {
    case 'running':
      return { label: '正在运行', tone: 'ok' }
    case 'paused':
      return { label: '已暂停', tone: 'warn' }
    case 'online':
      return { label: '等待心跳', tone: 'info' }
    default:
      return { label: '引擎离线', tone: 'err' }
  }
}

export function engineStateDescription(state: string): string {
  const map: Record<string, string> = {
    running: '运行中 · 检测 → 总结 → 投递新会话',
    paused: '已暂停 · 不检测、不总结、不写笔记',
    online: '引擎已启动，等待桥接心跳…',
    offline: '引擎离线 · 只能看/改笔记',
  }
  return map[state] ?? state
}

export function importStateInfo(state?: string): StatusInfo {
  switch (state) {
    case 'pending':
      return { label: '已排队，等待引擎领取', tone: 'info' }
    case 'running':
      return { label: '正在执行', tone: 'ok' }
    case 'done':
      return { label: '已完成', tone: 'ok' }
    case 'cancelled':
      return { label: '已取消', tone: 'warn' }
    case 'error':
      return { label: '出错停止', tone: 'err' }
    default:
      return { label: '没有任务', tone: 'muted' }
  }
}
