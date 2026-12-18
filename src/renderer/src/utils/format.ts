function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatClock(ts?: number | string | null): string {
  if (ts === undefined || ts === null || ts === '') return '—'
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return '—'
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatDateTime(ts?: number | string | null): string {
  if (ts === undefined || ts === null || ts === '') return '—'
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${formatClock(ts)}`
}

export function formatRelative(ts?: number | null): string {
  if (!ts) return '—'
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return '—'
  const diff = Date.now() - date.getTime()
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  const now = new Date()
  const sameDay = now.getFullYear() === date.getFullYear() && now.getMonth() === date.getMonth() && now.getDate() === date.getDate()
  if (sameDay) return `今天 ${formatClock(ts)}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (yesterday.getFullYear() === date.getFullYear() && yesterday.getMonth() === date.getMonth() && yesterday.getDate() === date.getDate()) {
    return `昨天 ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  if (now.getFullYear() === date.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  return formatDateTime(ts)
}

export function formatDuration(seconds: number): string {
  const total = Math.round(Number(seconds) || 0)
  if (total <= 0) return '时长未知'
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes}:${pad(secs)}`
}
