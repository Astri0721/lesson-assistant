/**
 * bili.mjs — B 站链接解析 / 课程合辑枚举 / 单集内容抓取（面板与桥接插件共用）
 *
 * 支持输入：
 *   BV1xxxxxxxxx                                       → 单集；多分P 枚举全部分P；属于合集则枚举整个合集
 *   https://www.bilibili.com/video/BV1xxxxxxx?p=3      → 同上，并标记当前分P（面板默认只勾这一集）
 *   https://space.bilibili.com/<mid>/channel/collectiondetail?sid=<season_id>  → 空间「合集」
 *   https://space.bilibili.com/<mid>/channel/seriesdetail?sid=<series_id>      → 空间「系列」
 *
 * 不支持（需要登录 Cookie，会明确报错）：收藏夹 / 稍后再看 / medialist 播放列表。
 *
 * ⚠️ 分P 的本质：一个 bvid 下有 N 个 cid。coursemap 自己抓内容时固定取第一分P 的 cid
 *    （lib/index.js: cid = d.cid ?? pages[0].cid），所以「按分P逐集」必须由我们自己带 cid
 *    去抓弹幕/字幕——这正是本模块存在的理由。
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const REFERER = 'https://www.bilibili.com/'
const API = 'https://api.bilibili.com'

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

let cachedBuvid3 = null
async function buvid3() {
  if (cachedBuvid3 !== null) return cachedBuvid3
  try {
    const res = await fetch(API + '/x/frontend/finger/spi', { headers: { 'User-Agent': UA } })
    const json = await res.json()
    cachedBuvid3 = (json && json.data && json.data.b_3) || ''
  } catch { cachedBuvid3 = '' }
  return cachedBuvid3
}

/** 带浏览器 UA + Referer 的 GET（B 站无这两样会 412）。 */
export async function biliGet(url, { json = true, timeoutMs = 15000, retries = 1 } = {}) {
  let lastError = null
  const cookie = await buvid3()
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs)
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Referer: REFERER,
          Accept: 'application/json, text/plain, */*',
          ...(cookie ? { Cookie: 'buvid3=' + cookie } : {}),
        },
        signal: ac.signal,
      })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const text = await res.text()
      return json ? JSON.parse(text) : text
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(800 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError
}

function stripHtml(text) { return String(text || '').replace(/<[^>]+>/g, '').trim() }
function decodeXml(text) {
  return String(text || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
}

/* ───────────────────────── 输入解析 ───────────────────────── */

/**
 * 解析用户粘贴的内容。
 * @returns {{ok:true, kind:'bvid'|'season'|'series', bvid?:string, page?:number, mid?:string, sid?:string}
 *          | {ok:false, error:string}}
 */
export function parseInput(input) {
  const raw = String(input || '').trim()
  if (raw === '') return { ok: false, error: '请输入 BV 号或 B 站链接' }

  // 1) 纯 BV 号
  const pureBv = /^(BV[0-9A-Za-z]{10})$/.exec(raw)
  if (pureBv) return { ok: true, kind: 'bvid', bvid: pureBv[1] }

  // 2) 空间合集 / 系列
  const space = /space\.bilibili\.com\/(\d+)\/channel\/(collectiondetail|seriesdetail)(?:\?|&|[^0-9]*)?sid=(\d+)/.exec(raw)
  if (space) {
    return { ok: true, kind: space[2] === 'seriesdetail' ? 'series' : 'season', mid: space[1], sid: space[3] }
  }

  // 3) 视频页（含 ?p=N）
  const bv = /(BV[0-9A-Za-z]{10})/.exec(raw)
  if (bv) {
    const m = /[?&]p=(\d+)/.exec(raw)
    return { ok: true, kind: 'bvid', bvid: bv[1], page: m ? Number(m[1]) : undefined }
  }

  // 4) 明确不支持的形态
  if (/medialist|bilibili\.com\/list\/|\/favlist/.test(raw)) {
    return { ok: false, error: '暂不支持收藏夹 / 稍后再看 / 播放列表（这类接口需要登录 Cookie）。请改用 BV 号、视频页链接，或空间页的「合集 / 系列」链接。' }
  }
  return { ok: false, error: '没认出这是 B 站链接或 BV 号：' + raw.slice(0, 80) }
}

/* ───────────────────────── 视频信息 ───────────────────────── */

/** 取单个视频的详情（标题/简介/分P/合集）。 */
export async function fetchView(bvid) {
  const json = await biliGet(API + '/x/web-interface/view?bvid=' + encodeURIComponent(bvid))
  if (!json || json.code !== 0 || !json.data) throw new Error('取视频信息失败（code=' + (json && json.code) + '）：' + bvid)
  const d = json.data
  const pages = (d.pages || []).map((p) => ({
    cid: p.cid,
    page: p.page,
    part: stripHtml(p.part || ''),
    duration: p.duration || 0,
  }))
  return {
    bvid: d.bvid,
    aid: d.aid,
    title: stripHtml(d.title || ''),
    desc: String(d.desc || '').trim(),
    owner: (d.owner && d.owner.name) || '',
    duration: d.duration || 0,
    pages,
    season: d.ugc_season
      ? {
        id: d.ugc_season.id,
        title: stripHtml(d.ugc_season.title || ''),
        episodes: (d.ugc_season.sections || []).flatMap((section) => section.episodes || []).map((ep) => ({
          bvid: ep.bvid,
          cid: ep.cid,
          title: stripHtml(ep.title || (ep.arc && ep.arc.title) || ''),
          duration: (ep.arc && ep.arc.duration) || 0,
          aid: (ep.arc && ep.arc.aid) || undefined,
        })),
      }
      : null,
  }
}

/** 空间「合集」（season）。 */
export async function fetchSeasonArchives(mid, seasonId) {
  const out = []
  const seeMore = async (pageNum) => {
    const url = API + '/x/polymer/web-space/seasons_archives_list?mid=' + mid + '&season_id=' + seasonId +
      '&sort_reverse=false&page_num=' + pageNum + '&page_size=30'
    const json = await biliGet(url)
    if (!json || json.code !== 0) throw new Error('取空间合集失败（code=' + (json && json.code) + '）')
    const data = json.data || {}
    for (const arc of data.archives || []) {
      out.push({ bvid: arc.bvid, title: stripHtml(arc.title || ''), duration: arc.duration || 0 })
    }
    return Number(data.page && data.page.total) || out.length
  }
  let pageNum = 1
  let total = await seeMore(pageNum)
  while (out.length < total && pageNum < 20) {
    pageNum += 1
    await seeMore(pageNum)
    if (out.length >= total) break
    await sleep(300)
  }
  return out
}

/** 空间「系列」（series）。 */
export async function fetchSeriesArchives(mid, seriesId) {
  const json = await biliGet(API + '/x/series/archives?mid=' + mid + '&series_id=' + seriesId + '&only_normal=true&sort=asc&pn=1&ps=100')
  if (!json || json.code !== 0) throw new Error('取空间系列失败（code=' + (json && json.code) + '）')
  const data = json.data || {}
  return (data.archives || []).map((arc) => ({ bvid: arc.bvid, title: stripHtml(arc.title || ''), duration: arc.duration || 0 }))
}

/**
 * 把一个输入展开成「可导入的集列表」。
 * @returns {{ok:true, source:object, collection:{title:string, kind:string, count:number},
 *            episodes:Array<{index:number, title:string, bvid:string, cid:number|null, duration:number, note:string}>}
 *          | {ok:false, error:string}}
 */
export async function resolveInput(input) {
  const parsed = parseInput(input)
  if (!parsed.ok) return parsed
  try {
    if (parsed.kind === 'bvid') {
      const view = await fetchView(parsed.bvid)
      if (view.season && view.season.episodes.length > 0) {
        const episodes = view.season.episodes.map((ep, i) => ({
          index: i + 1,
          title: ep.title,
          bvid: ep.bvid,
          cid: ep.cid || null,
          aid: ep.aid || null,
          duration: ep.duration,
          note: '',
        }))
        return {
          ok: true,
          source: { kind: 'bvid', bvid: parsed.bvid, page: parsed.page },
          collection: { title: view.season.title || view.title, kind: 'season', count: episodes.length, mainTitle: view.title },
          episodes,
        }
      }
      if (view.pages.length > 1) {
        const episodes = view.pages.map((p) => ({
          index: p.page,
          title: p.part ? 'P' + p.page + ' ' + p.part : 'P' + p.page,
          bvid: view.bvid,
          cid: p.cid,
          aid: view.aid,
          duration: p.duration,
          note: '',
        }))
        return {
          ok: true,
          source: { kind: 'bvid', bvid: parsed.bvid, page: parsed.page },
          collection: { title: view.title, kind: 'multipart', count: episodes.length, mainTitle: view.title, currentPage: parsed.page || 1 },
          episodes,
        }
      }
      const only = view.pages[0] || { cid: null, duration: view.duration }
      return {
        ok: true,
        source: { kind: 'bvid', bvid: parsed.bvid, page: 1 },
        collection: { title: view.title, kind: 'single', count: 1, mainTitle: view.title },
        episodes: [{ index: 1, title: view.title, bvid: view.bvid, cid: only.cid || null, aid: view.aid, duration: only.duration || view.duration, note: '' }],
      }
    }
    if (parsed.kind === 'season' || parsed.kind === 'series') {
      const archives = parsed.kind === 'season'
        ? await fetchSeasonArchives(parsed.mid, parsed.sid)
        : await fetchSeriesArchives(parsed.mid, parsed.sid)
      if (archives.length === 0) return { ok: false, error: '这个' + (parsed.kind === 'season' ? '合集' : '系列') + '里没有可导入的视频' }
      const episodes = archives.map((arc, i) => ({
        index: i + 1,
        title: arc.title,
        bvid: arc.bvid,
        cid: null,          // 执行时再按 bvid 取 cid
        aid: null,
        duration: arc.duration,
        note: '',
      }))
      return {
        ok: true,
        source: { kind: parsed.kind, mid: parsed.mid, sid: parsed.sid },
        collection: { title: (parsed.kind === 'season' ? '空间合集 ' : '空间系列 ') + parsed.sid, kind: parsed.kind, count: episodes.length },
        episodes,
      }
    }
    return { ok: false, error: '暂不支持的输入类型' }
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) }
  }
}

/* ───────────────────────── 单集内容抓取 ───────────────────────── */

const MAX_DANMAKU = 120
const MAX_COMMENTS = 20

/** 该集的弹幕（按 cid，分P 才有意义）、热评（按 aid，全视频共用）、字幕。 */
export async function fetchEpisodeContent({ bvid, cid, aid }) {
  const out = { bvid, cid: cid || null, aid: aid || null, desc: '', tags: [], danmaku: [], comments: [], transcript: '' }
  let view = null
  try { view = await fetchView(bvid) } catch { /* 忽略 */ }
  if (view) {
    out.desc = view.desc
    out.aid = out.aid || view.aid
    if (!out.cid) out.cid = (view.pages[0] && view.pages[0].cid) || null
    out.owner = view.owner
  }
  try {
    const tags = await biliGet(API + '/x/tag/archive/tags?bvid=' + encodeURIComponent(bvid))
    if (tags && tags.code === 0 && Array.isArray(tags.data)) out.tags = tags.data.map((t) => String(t.tag_name || '').trim()).filter(Boolean).slice(0, 10)
  } catch { /* 忽略 */ }
  if (out.cid) {
    try {
      const xml = await biliGet('https://comment.bilibili.com/' + out.cid + '.xml', { json: false })
      const items = []
      const re = /<d[^>]*>([\s\S]*?)<\/d>/g
      let m
      while ((m = re.exec(xml)) !== null) {
        const text = decodeXml(m[1]).trim()
        if (!text) continue
        if (text.startsWith('[') && text.endsWith(']')) continue
        items.push(text)
        if (items.length >= MAX_DANMAKU * 2) break
      }
      const seen = new Set()
      out.danmaku = items.filter((t) => (seen.has(t) ? false : (seen.add(t), true))).slice(0, MAX_DANMAKU)
    } catch { /* 忽略 */ }
  }
  if (out.aid) {
    try {
      const reply = await biliGet(API + '/x/v2/reply?type=1&oid=' + out.aid + '&sort=2&ps=' + MAX_COMMENTS + '&pn=1')
      if (reply && reply.code === 0) {
        out.comments = ((reply.data && reply.data.replies) || [])
          .map((r) => String((r.content && r.content.message) || '').trim())
          .filter(Boolean)
          .slice(0, MAX_COMMENTS)
      }
    } catch { /* 忽略 */ }
  }
  return out
}
