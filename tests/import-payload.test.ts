import { describe, expect, it } from 'vitest'
import { toImportStartPayload } from '../src/shared/import-payload'

describe('import IPC payload', () => {
  it('projects resolved state to structured-cloneable plain data', () => {
    const reactiveLike = {
      index: 1,
      title: '第一集',
      bvid: 'BV1test',
      cid: 123,
      aid: 456,
      duration: 789,
      imported: false,
      extra: () => 'must not cross IPC',
    }
    const collection = {
      title: '合集',
      kind: 'multipart',
      count: 1,
      mainTitle: '主标题',
      extra: new Map([['bad', 1]]),
    }
    const payload = toImportStartPayload([reactiveLike], 20, false, collection)
    expect(payload).toEqual({
      episodes: [{ index: 1, title: '第一集', bvid: 'BV1test', cid: 123, aid: 456, duration: 789 }],
      maxEpisodes: 20,
      autoDeliver: false,
      collection: { title: '合集', kind: 'multipart', count: 1, mainTitle: '主标题' },
    })
    expect(structuredClone(payload)).toEqual(payload)
  })
})
