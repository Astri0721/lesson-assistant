// src/shared/bili.mjs
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var REFERER = "https://www.bilibili.com/";
var API = "https://api.bilibili.com";
var sleep = (ms) => new Promise((done) => setTimeout(done, ms));
var cachedBuvid3 = null;
async function buvid3() {
  if (cachedBuvid3 !== null) return cachedBuvid3;
  try {
    const res = await fetch(API + "/x/frontend/finger/spi", { headers: { "User-Agent": UA } });
    const json = await res.json();
    cachedBuvid3 = json && json.data && json.data.b_3 || "";
  } catch {
    cachedBuvid3 = "";
  }
  return cachedBuvid3;
}
async function biliGet(url, { json = true, timeoutMs = 15e3, retries = 1 } = {}) {
  let lastError = null;
  const cookie = await buvid3();
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error("timeout")), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": UA,
          Referer: REFERER,
          Accept: "application/json, text/plain, */*",
          ...cookie ? { Cookie: "buvid3=" + cookie } : {}
        },
        signal: ac.signal
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      return json ? JSON.parse(text) : text;
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(800 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}
function stripHtml(text) {
  return String(text || "").replace(/<[^>]+>/g, "").trim();
}
function decodeXml(text) {
  return String(text || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
}
function parseInput(input) {
  const raw = String(input || "").trim();
  if (raw === "") return { ok: false, error: "\u8BF7\u8F93\u5165 BV \u53F7\u6216 B \u7AD9\u94FE\u63A5" };
  const pureBv = /^(BV[0-9A-Za-z]{10})$/.exec(raw);
  if (pureBv) return { ok: true, kind: "bvid", bvid: pureBv[1] };
  const space = /space\.bilibili\.com\/(\d+)\/channel\/(collectiondetail|seriesdetail)(?:\?|&|[^0-9]*)?sid=(\d+)/.exec(raw);
  if (space) {
    return { ok: true, kind: space[2] === "seriesdetail" ? "series" : "season", mid: space[1], sid: space[3] };
  }
  const bv = /(BV[0-9A-Za-z]{10})/.exec(raw);
  if (bv) {
    const m = /[?&]p=(\d+)/.exec(raw);
    return { ok: true, kind: "bvid", bvid: bv[1], page: m ? Number(m[1]) : void 0 };
  }
  if (/medialist|bilibili\.com\/list\/|\/favlist/.test(raw)) {
    return { ok: false, error: "\u6682\u4E0D\u652F\u6301\u6536\u85CF\u5939 / \u7A0D\u540E\u518D\u770B / \u64AD\u653E\u5217\u8868\uFF08\u8FD9\u7C7B\u63A5\u53E3\u9700\u8981\u767B\u5F55 Cookie\uFF09\u3002\u8BF7\u6539\u7528 BV \u53F7\u3001\u89C6\u9891\u9875\u94FE\u63A5\uFF0C\u6216\u7A7A\u95F4\u9875\u7684\u300C\u5408\u96C6 / \u7CFB\u5217\u300D\u94FE\u63A5\u3002" };
  }
  return { ok: false, error: "\u6CA1\u8BA4\u51FA\u8FD9\u662F B \u7AD9\u94FE\u63A5\u6216 BV \u53F7\uFF1A" + raw.slice(0, 80) };
}
async function fetchView(bvid) {
  const json = await biliGet(API + "/x/web-interface/view?bvid=" + encodeURIComponent(bvid));
  if (!json || json.code !== 0 || !json.data) throw new Error("\u53D6\u89C6\u9891\u4FE1\u606F\u5931\u8D25\uFF08code=" + (json && json.code) + "\uFF09\uFF1A" + bvid);
  const d = json.data;
  const pages = (d.pages || []).map((p) => ({
    cid: p.cid,
    page: p.page,
    part: stripHtml(p.part || ""),
    duration: p.duration || 0
  }));
  return {
    bvid: d.bvid,
    aid: d.aid,
    title: stripHtml(d.title || ""),
    desc: String(d.desc || "").trim(),
    owner: d.owner && d.owner.name || "",
    duration: d.duration || 0,
    pages,
    season: d.ugc_season ? {
      id: d.ugc_season.id,
      title: stripHtml(d.ugc_season.title || ""),
      episodes: (d.ugc_season.sections || []).flatMap((section) => section.episodes || []).map((ep) => ({
        bvid: ep.bvid,
        cid: ep.cid,
        title: stripHtml(ep.title || ep.arc && ep.arc.title || ""),
        duration: ep.arc && ep.arc.duration || 0,
        aid: ep.arc && ep.arc.aid || void 0
      }))
    } : null
  };
}
async function fetchSeasonArchives(mid, seasonId) {
  const out = [];
  const seeMore = async (pageNum2) => {
    const url = API + "/x/polymer/web-space/seasons_archives_list?mid=" + mid + "&season_id=" + seasonId + "&sort_reverse=false&page_num=" + pageNum2 + "&page_size=30";
    const json = await biliGet(url);
    if (!json || json.code !== 0) throw new Error("\u53D6\u7A7A\u95F4\u5408\u96C6\u5931\u8D25\uFF08code=" + (json && json.code) + "\uFF09");
    const data = json.data || {};
    for (const arc of data.archives || []) {
      out.push({ bvid: arc.bvid, title: stripHtml(arc.title || ""), duration: arc.duration || 0 });
    }
    return Number(data.page && data.page.total) || out.length;
  };
  let pageNum = 1;
  let total = await seeMore(pageNum);
  while (out.length < total && pageNum < 20) {
    pageNum += 1;
    await seeMore(pageNum);
    if (out.length >= total) break;
    await sleep(300);
  }
  return out;
}
async function fetchSeriesArchives(mid, seriesId) {
  const json = await biliGet(API + "/x/series/archives?mid=" + mid + "&series_id=" + seriesId + "&only_normal=true&sort=asc&pn=1&ps=100");
  if (!json || json.code !== 0) throw new Error("\u53D6\u7A7A\u95F4\u7CFB\u5217\u5931\u8D25\uFF08code=" + (json && json.code) + "\uFF09");
  const data = json.data || {};
  return (data.archives || []).map((arc) => ({ bvid: arc.bvid, title: stripHtml(arc.title || ""), duration: arc.duration || 0 }));
}
async function resolveInput(input) {
  const parsed = parseInput(input);
  if (!parsed.ok) return parsed;
  try {
    if (parsed.kind === "bvid") {
      const view = await fetchView(parsed.bvid);
      if (view.season && view.season.episodes.length > 0) {
        const episodes = view.season.episodes.map((ep, i) => ({
          index: i + 1,
          title: ep.title,
          bvid: ep.bvid,
          cid: ep.cid || null,
          aid: ep.aid || null,
          duration: ep.duration,
          note: ""
        }));
        return {
          ok: true,
          source: { kind: "bvid", bvid: parsed.bvid, page: parsed.page },
          collection: { title: view.season.title || view.title, kind: "season", count: episodes.length, mainTitle: view.title },
          episodes
        };
      }
      if (view.pages.length > 1) {
        const episodes = view.pages.map((p) => ({
          index: p.page,
          title: p.part ? "P" + p.page + " " + p.part : "P" + p.page,
          bvid: view.bvid,
          cid: p.cid,
          aid: view.aid,
          duration: p.duration,
          note: ""
        }));
        return {
          ok: true,
          source: { kind: "bvid", bvid: parsed.bvid, page: parsed.page },
          collection: { title: view.title, kind: "multipart", count: episodes.length, mainTitle: view.title, currentPage: parsed.page || 1 },
          episodes
        };
      }
      const only = view.pages[0] || { cid: null, duration: view.duration };
      return {
        ok: true,
        source: { kind: "bvid", bvid: parsed.bvid, page: 1 },
        collection: { title: view.title, kind: "single", count: 1, mainTitle: view.title },
        episodes: [{ index: 1, title: view.title, bvid: view.bvid, cid: only.cid || null, aid: view.aid, duration: only.duration || view.duration, note: "" }]
      };
    }
    if (parsed.kind === "season" || parsed.kind === "series") {
      const archives = parsed.kind === "season" ? await fetchSeasonArchives(parsed.mid, parsed.sid) : await fetchSeriesArchives(parsed.mid, parsed.sid);
      if (archives.length === 0) return { ok: false, error: "\u8FD9\u4E2A" + (parsed.kind === "season" ? "\u5408\u96C6" : "\u7CFB\u5217") + "\u91CC\u6CA1\u6709\u53EF\u5BFC\u5165\u7684\u89C6\u9891" };
      const episodes = archives.map((arc, i) => ({
        index: i + 1,
        title: arc.title,
        bvid: arc.bvid,
        cid: null,
        // 执行时再按 bvid 取 cid
        aid: null,
        duration: arc.duration,
        note: ""
      }));
      return {
        ok: true,
        source: { kind: parsed.kind, mid: parsed.mid, sid: parsed.sid },
        collection: { title: (parsed.kind === "season" ? "\u7A7A\u95F4\u5408\u96C6 " : "\u7A7A\u95F4\u7CFB\u5217 ") + parsed.sid, kind: parsed.kind, count: episodes.length },
        episodes
      };
    }
    return { ok: false, error: "\u6682\u4E0D\u652F\u6301\u7684\u8F93\u5165\u7C7B\u578B" };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) };
  }
}
var MAX_DANMAKU = 120;
var MAX_COMMENTS = 20;
async function fetchEpisodeContent({ bvid, cid, aid }) {
  const out = { bvid, cid: cid || null, aid: aid || null, desc: "", tags: [], danmaku: [], comments: [], transcript: "" };
  let view = null;
  try {
    view = await fetchView(bvid);
  } catch {
  }
  if (view) {
    out.desc = view.desc;
    out.aid = out.aid || view.aid;
    if (!out.cid) out.cid = view.pages[0] && view.pages[0].cid || null;
    out.owner = view.owner;
  }
  try {
    const tags = await biliGet(API + "/x/tag/archive/tags?bvid=" + encodeURIComponent(bvid));
    if (tags && tags.code === 0 && Array.isArray(tags.data)) out.tags = tags.data.map((t) => String(t.tag_name || "").trim()).filter(Boolean).slice(0, 10);
  } catch {
  }
  if (out.cid) {
    try {
      const xml = await biliGet("https://comment.bilibili.com/" + out.cid + ".xml", { json: false });
      const items = [];
      const re = /<d[^>]*>([\s\S]*?)<\/d>/g;
      let m;
      while ((m = re.exec(xml)) !== null) {
        const text = decodeXml(m[1]).trim();
        if (!text) continue;
        if (text.startsWith("[") && text.endsWith("]")) continue;
        items.push(text);
        if (items.length >= MAX_DANMAKU * 2) break;
      }
      const seen = /* @__PURE__ */ new Set();
      out.danmaku = items.filter((t) => seen.has(t) ? false : (seen.add(t), true)).slice(0, MAX_DANMAKU);
    } catch {
    }
  }
  if (out.aid) {
    try {
      const reply = await biliGet(API + "/x/v2/reply?type=1&oid=" + out.aid + "&sort=2&ps=" + MAX_COMMENTS + "&pn=1");
      if (reply && reply.code === 0) {
        out.comments = (reply.data && reply.data.replies || []).map((r) => String(r.content && r.content.message || "").trim()).filter(Boolean).slice(0, MAX_COMMENTS);
      }
    } catch {
    }
  }
  return out;
}
export {
  biliGet,
  fetchEpisodeContent,
  fetchSeasonArchives,
  fetchSeriesArchives,
  fetchView,
  parseInput,
  resolveInput
};
