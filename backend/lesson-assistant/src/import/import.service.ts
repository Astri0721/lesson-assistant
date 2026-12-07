import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common'
import { rmSync } from 'node:fs'
import type { NotesCoreFull } from '../core/notes-types.js'
import { loadShared } from '../core/shared-loader.js'
import { StateService } from '../state/state.service.js'

export const IMPORT_DEFAULT_MAX = 20
export const IMPORT_HARD_MAX = 60
export const BILI_RESOLVER = Symbol('BILI_RESOLVER')

export interface BiliResolved {
  ok: boolean
  error?: string
  source?: string
  collection?: { title?: string; kind?: string; count?: number; currentPage?: number }
  episodes?: Array<{ index: number; title?: string; bvid?: string; cid?: number | null; aid?: number | null }>
  [key: string]: unknown
}

export type BiliResolver = { resolveInput(input: string): Promise<BiliResolved> | BiliResolved }

/* 纯函数（导出便于单测） */

/** 去掉「P3、」式分P前缀；空标题时回退原值。 */
export function cleanTitle(title: string): string {
  return title.replace(/^(P|p)\d+[\s.、:：-]*/, '').trim() || title
}

/** 给每一集打「已导入」标记：已知 key 以 '#'+normTitle(clean) 或 '#'+normTitle(原题) 结尾。 */
export function markImported<T extends { title?: string }>(episodes: T[], knownKeys: Iterable<string>, normTitle: (t: string) => string): Array<T & { imported: boolean }> {
  return episodes.map((episode) => {
    const title = String(episode.title || '')
    const clean = cleanTitle(title)
    const imported = [...knownKeys].some((key) => key.endsWith('#' + normTitle(clean)) || key.endsWith('#' + normTitle(title)))
    return { ...episode, imported }
  })
}

/** 默认勾选：multipart→当前分P（存在）否则前 5 个未导入；single→全部未导入；截断到默认上限。 */
export function defaultSelection(episodes: Array<{ index: number; imported?: boolean }>, collection: { kind?: string; currentPage?: number } | undefined, max = IMPORT_DEFAULT_MAX): number[] {
  const selected: number[] = []
  const kind = collection?.kind ?? 'single'
  if (kind === 'multipart') {
    const currentPage = Number(collection?.currentPage) || 0
    if (currentPage > 0 && episodes.some((e) => e.index === currentPage)) selected.push(currentPage)
    else for (const episode of episodes.filter((e) => !e.imported).slice(0, 5)) selected.push(episode.index)
  } else {
    for (const episode of episodes.filter((e) => !e.imported)) selected.push(episode.index)
  }
  return selected.slice(0, max)
}

@Injectable()
export class ImportService {
  private biliPromise: Promise<BiliResolver> | null = null

  constructor(
    private readonly state: StateService,
    @Optional() @Inject(BILI_RESOLVER) private readonly resolver?: BiliResolver,
  ) {}

  private bili(): Promise<BiliResolver> {
    if (this.resolver) return Promise.resolve(this.resolver)
    this.biliPromise ??= loadShared<BiliResolver>('bili')
    return this.biliPromise
  }

  private async core(): Promise<NotesCoreFull> {
    return this.state.core()
  }

  private existingNoteKeys(core: NotesCoreFull): Set<string> {
    const keys = new Set<string>()
    for (const note of core.listNotes(this.state.paths.manualsDir)) keys.add(core.noteKey(note.subject, note.title))
    return keys
  }

  async resolve(input: string) {
    const resolved = await (await this.bili()).resolveInput(input)
    if (!resolved.ok) return resolved
    const core = await this.core()
    const episodes = markImported(resolved.episodes ?? [], this.existingNoteKeys(core), (t) => core.normTitle(t))
    const collection = resolved.collection || { title: '', kind: 'single', count: episodes.length }
    const defaultSelected = defaultSelection(episodes, collection)
    return {
      ok: true,
      source: resolved.source,
      collection: { ...collection, count: episodes.length },
      episodes,
      defaultSelected,
      limits: { defaultMax: IMPORT_DEFAULT_MAX, hardMax: IMPORT_HARD_MAX },
      engineFresh: this.state.engineFresh(this.state.readEngine()),
    }
  }

  async start(body: Record<string, unknown>) {
    const episodes = Array.isArray(body.episodes) ? (body.episodes as Array<Record<string, unknown>>) : []
    if (episodes.length === 0) throw new BadRequestException({ ok: false, error: '没有勾选任何一集' })
    const maxEpisodes = Math.min(IMPORT_HARD_MAX, Math.max(1, Number(body.maxEpisodes) || IMPORT_DEFAULT_MAX))
    const picked = episodes
      .slice(0, maxEpisodes)
      .map((episode, i) => ({
        index: Number(episode.index) || i + 1,
        title: typeof episode.title === 'string' ? episode.title : '',
        bvid: typeof episode.bvid === 'string' ? episode.bvid : '',
        cid: episode.cid ? Number(episode.cid) : null,
        aid: episode.aid ? Number(episode.aid) : null,
      }))
      .filter((episode) => episode.bvid !== '')
    if (picked.length === 0) throw new BadRequestException({ ok: false, error: '勾选的集缺少 bvid' })
    const job = {
      id: 'imp-' + Date.now(),
      createdAt: Date.now(),
      cancel: false,
      options: { autoDeliver: body.autoDeliver === true },
      collection: body.collection && typeof body.collection === 'object' ? body.collection : { title: '', kind: 'multipart' },
      episodes: picked,
    }
    try {
      rmSync(this.state.paths.importStatusPath, { force: true })
    } catch {
      /* 忽略 */
    }
    const core = await this.core()
    core.atomicWrite(this.state.paths.importJobPath, JSON.stringify(job, null, 2) + '\n')
    return {
      ok: true,
      job: { id: job.id, total: job.episodes.length },
      queued: picked.length,
      engineFresh: this.state.engineFresh(this.state.readEngine()),
    }
  }

  async cancel() {
    const core = await this.core()
    const job = core.readJsonSafe(this.state.paths.importJobPath, null) as { cancel?: boolean; episodes?: unknown } | null
    if (!job || typeof job !== 'object' || !Array.isArray(job.episodes)) {
      throw new BadRequestException({ ok: false, error: '当前没有导入任务' })
    }
    job.cancel = true
    core.atomicWrite(this.state.paths.importJobPath, JSON.stringify(job, null, 2) + '\n')
    return { ok: true, message: '已请求取消：当前这一集处理完就停' }
  }
}
