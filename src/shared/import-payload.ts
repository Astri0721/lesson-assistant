import type { ImportEpisode } from './api-types'
import type { ImportStartPayload } from './ipc'

/**
 * Vue/Pinia state can be a reactive Proxy. Keep the IPC boundary plain and
 * explicit so Electron's structured clone never receives a Proxy or an
 * incidental non-cloneable property from the resolved import result.
 */
export function toImportStartPayload(
  episodes: readonly ImportEpisode[],
  maxEpisodes: number,
  autoDeliver: boolean,
  collection: Record<string, unknown> | null | undefined,
): ImportStartPayload {
  const source = collection && typeof collection === 'object' ? collection : {}
  const cleanCollection: Record<string, unknown> = {
    title: typeof source.title === 'string' ? source.title : '',
    kind: typeof source.kind === 'string' ? source.kind : 'multipart',
    count: Number.isFinite(Number(source.count)) ? Number(source.count) : episodes.length,
  }
  for (const key of ['currentPage', 'mainTitle']) {
    if (key === 'currentPage' && Number.isInteger(source[key])) cleanCollection[key] = Number(source[key])
    if (key === 'mainTitle' && typeof source[key] === 'string') cleanCollection[key] = source[key]
  }
  return {
    episodes: episodes.map((episode, i) => ({
      index: Number.isInteger(episode.index) ? episode.index : i + 1,
      title: typeof episode.title === 'string' ? episode.title : '',
      bvid: typeof episode.bvid === 'string' ? episode.bvid : '',
      cid: Number.isFinite(Number(episode.cid)) ? Number(episode.cid) : null,
      aid: Number.isFinite(Number(episode.aid)) ? Number(episode.aid) : null,
      duration: Number.isFinite(Number(episode.duration)) ? Number(episode.duration) : 0,
    })),
    maxEpisodes,
    autoDeliver,
    collection: cleanCollection,
  }
}
