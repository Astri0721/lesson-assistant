import type { NoteDetail, ResolvedImport, Snapshot } from './types'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    /* 空响应 */
  }
  const payload = (data ?? {}) as { ok?: boolean; error?: string }
  if (!res.ok || payload.ok === false) {
    throw new ApiError(res.status, payload.error || 'HTTP ' + res.status)
  }
  return data as T
}

export const getState = () => request<Snapshot>('/api/state')
export const getLogs = (kind: string) => request<{ ok: boolean; kind: string; lines: string[] }>('/api/logs?kind=' + encodeURIComponent(kind))

export const postControl = (patch: Record<string, unknown>) =>
  request<{ ok: boolean; control: Snapshot['control'] }>('/api/control', { method: 'POST', body: JSON.stringify(patch) })

export const getNote = (id: string) => request<{ ok: boolean; note: NoteDetail }>('/api/notes/' + encodeURIComponent(id))

export type NoteAction = 'edit' | 'recategorize' | 'delete' | 'redeliver'
export const postNoteAction = (id: string, action: NoteAction, extra: Record<string, unknown> = {}) =>
  request<{ ok: boolean; [key: string]: unknown }>('/api/notes/' + encodeURIComponent(id), {
    method: 'POST',
    body: JSON.stringify({ action, ...extra }),
  })

export const startEngine = () =>
  request<{ ok: boolean; already?: boolean; started?: boolean; message?: string }>('/api/engine/start', { method: 'POST', body: '{}' })

export const resolveImport = (input: string) =>
  request<ResolvedImport>('/api/import/resolve', { method: 'POST', body: JSON.stringify({ input }) })

export const startImport = (payload: {
  episodes: unknown[]
  maxEpisodes: number
  autoDeliver: boolean
  collection: unknown
}) =>
  request<{ ok: boolean; job: { id: string; total: number }; queued: number; engineFresh: boolean }>('/api/import/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

export const cancelImport = () =>
  request<{ ok: boolean; message?: string }>('/api/import/cancel', { method: 'POST', body: '{}' })
