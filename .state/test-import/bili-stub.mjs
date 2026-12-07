export async function fetchEpisodeContent(input) {
  return { bvid: input.bvid, cid: input.cid || 111, aid: 222, desc: "课程简介：本节讲解基础概念", tags: ["测试标签"],
    danmaku: ["讲得真清楚", "这个图好懂"], comments: ["求课件"], transcript: "" }
}
export function parseInput(input) { return { ok: true, kind: "bvid", bvid: String(input) } }
export async function resolveInput(input) { return { ok: true, collection: { title: "stub" }, episodes: [] } }