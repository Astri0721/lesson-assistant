# 课程助手控制台 · 接口与文件契约

> 面板 = `backend/lesson-assistant`（NestJS 12，仅监听 127.0.0.1:43130，同时静态托管 `frontend/dist`）。旧实现已归档 `legacy/web/`（server.mjs + public/index.html）。
> 桥接插件 = `plugin/dsh-course-notes`（跑在 DSH 宿主里）。两者只通过两个 JSON 文件 + 一个请求队列通信，
> 所以**面板在 DSH 关闭时依然可用**：能看、能改、能调参数，只是引擎侧暂不生效。

## 1. 文件契约

### 1.1 `.state/app-control.json`（面板**写**，桥接**读**）

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `version` | number | 1 | 契约版本 |
| `updatedAt` | number | 0 | 面板写入时间（毫秒） |
| `enabled` | boolean | true | **总开关**：false → coursemap `enabled:false`（不检测/不抓取/不总结/不写盘） |
| `pollIntervalMs` | number | 15000 | coursemap 前台窗口轮询间隔，面板限制 5000–120000 |
| `stablePolls` | number | 2 | 连续 N 次稳定才处理，1–5 |
| `bridgePollMs` | number | 8000 | 桥接扫描间隔，2000–60000 |
| `deliverEnabled` | boolean | true | 是否自动把新笔记投递成新会话（手动交付不受影响） |
| `serialization` | boolean | true | 面板改笔记前是否先暂停引擎（防整文件写冲突） |
| `requests` | array | [] | 一次性请求队列，目前只有 `redeliver` |

### 1.2 `.state/engine.json`（桥接**写**，面板**读**；每 5s 刷新）

```json
{
  "version": 1, "alive": true, "ts": 1795321000000, "pid": 12345,
  "coursemap": { "entryFound": true, "enabled": true, "pollIntervalMs": 15000, "stablePolls": 2, "outputDir": "E:\课程助手\知识地图" },
  "bridge": { "pollMs": 8000, "deliverEnabled": true, "lastTickAt": 0, "lastError": "", "ledger": { "total": 11, "counts": {} } },
  "applied": { "enabled": true, "pollIntervalMs": 15000, "at": 1795321000000 },
  "done": ["r-1795321000123"],
  "cordisYmlGuard": "ok",
  "control": { "enabled": true, "pollIntervalMs": 15000, "stablePolls": 2, "bridgePollMs": 8000, "deliverEnabled": true }
}
```

`ts` 超过 20s 未刷新 = 桥接未上报（DSH 没开，或插件没加载）。

## 2. 面板 HTTP API

响应统一为 `{ ok: boolean, ... }`；失败时 `ok:false` 且带 `error`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ok, version, port}`，启动器用它判断服务是否已在跑 |
| GET | `/api/state` | 全量快照：`control / engine / engineOnline / state / foreground / events / pipeline / notes / env` |
| GET | `/api/events` | SSE，每 3s 推一次与 `/api/state` 同结构的快照 |
| POST | `/api/control` | 部分更新控制文件：`enabled / pollIntervalMs / stablePolls / bridgePollMs / deliverEnabled / serialization` |
| GET | `/api/notes/:id` | 单篇全文；`id = 学科 + '#' + 归一化标题`（URL 编码）。列表已在 `/api/state` 的 `notes` 里 |
| POST | `/api/notes/:id` | `{action:'edit', body}` / `{action:'recategorize', subject, create}` / `{action:'delete'}` / `{action:'redeliver'}` |
| GET | `/api/logs?kind=poll`（也可 `delivery` / `engine`） | 尾部 200 行 |
| POST | `/api/engine/start` | 启动 DSH Desktop（已在跑则返回 already） |
| GET | `/api/foreground` | 强制刷新一次前台窗口读取 |

`state` 取值：`running`（运行中）/ `paused`（在线但开关关）/ `online`（在线但无心跳）/ `offline`（引擎离线）。

## 3. 写操作的副作用（面板自动处理）

| 操作 | 同步对象 |
| --- | --- |
| edit | 学科手册该块 → `笔记中心` 单篇（保留 YAML 头）→ 台账（`status:delivered`，防重复投递）→ 该学科 `学习手册.docx` |
| recategorize | 源/目标手册（含学科总览重建）→ `state.json` 的 subjects/videos → 台账键搬移 → `笔记中心` 目录迁移 → 两份 docx + `课程总览.docx` |
| delete | 移除手册块 → `state.json` → 台账键 → `笔记中心` 文件 → docx + 总览 |
| redeliver | 入 `requests` 队列，由桥接在下一个控制周期（≤2s）执行 `de_session spawn` |

⚠️ 改学科时**先写目标手册、再写源手册**（反过来目标写失败会丢笔记，2026-11-22 实测踩坑）。
学科名会被当作文件名，必须与 `safeSegment` 往返一致，否则直接拒绝（避免写成另一个名字）。

## 4. 桌面快捷方式

`%USERPROFILE%\Desktop\课程助手.lnk` → `wscript.exe "E:\课程助手\scripts\launch.vbs"`：

1. 探 `http://127.0.0.1:43130/api/health`，没起就以隐藏窗口拉起 `node backend\lesson-assistant\dist\main.js`（cwd 设到 backend\lesson-assistant；`node` 不在 PATH 时回落 `D:\Nodejs 2026\node.exe`）；
2. 等端口就绪（最多 10s）后用默认浏览器打开面板。

## 5. 批量导入（合辑 / 分P）

面板 →「批量导入」页签。**枚举在面板做（离线可用），执行在桥接插件做**（要 LLM 与写盘）。两者用两个文件交接：

### 5.1 `.state/import-job.json`（面板**写**，桥接**读**）

```json
{
  "id": "imp-1795421932974",
  "createdAt": 1795421932974,
  "cancel": false,
  "options": { "autoDeliver": false },
  "collection": { "title": "【授权】李宏毅2023春机器学习课程", "kind": "multipart", "count": 64 },
  "episodes": [
    { "index": 3, "title": "P3 (正课)【生成式AI】ChatGPT原理剖析(2_3)-预训练", "bvid": "BV1TD4y137mP", "cid": 1025947105, "aid": 737568079 }
  ]
}
```

- `cancel: true` → 桥接在**当前这一集跑完后**停下（状态置 `cancelled`）。
- 换新任务 = 写新的 `id`（桥接按 id 重建状态、从头跑）。

### 5.2 `.state/import-status.json`（桥接**写**，面板**读**）

```json
{
  "version": 1, "jobId": "imp-...", "state": "running",
  "total": 12, "done": 3,
  "current": { "index": 4, "title": "P4 ...", "startedAt": 1795421933000 },
  "results": [
    { "index": 1, "title": "机器学习 2023 规则说明", "ok": true, "subject": "机器学习", "noteFile": "E:\课程助手\笔记中心\机器学习\....md", "ms": 24310 },
    { "index": 2, "title": "...", "ok": true, "skipped": true, "message": "已存在同名笔记，跳过" }
  ],
  "startedAt": 0, "updatedAt": 0, "finishedAt": 0, "lastError": ""
}
```

`state`：`running` / `done` / `cancelled` / `error`。心跳 `engine.json` 里也有精简版 `import` 字段，供面板 3s 刷新显示进度。

### 5.3 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/import/resolve` | `{input}` → 解析并展开：`{ok, collection:{title,kind,count,currentPage?}, episodes:[{index,title,bvid,cid,duration,imported}], defaultSelected[], limits}`；解析失败返回 `{ok:false,error}`。**不需要引擎在线** |
| POST | `/api/import/start` | `{episodes:[...], maxEpisodes, autoDeliver, collection}` → 写 job 文件（截断到上限，默认 20 / 上限 60） |
| POST | `/api/import/cancel` | 给当前 job 打 `cancel:true` |
| GET | `/api/state` | 含 `import` 摘要（合并 job + status） |

### 5.4 枚举能力（`shared/bili.mjs`）

| 输入 | 行为 |
| --- | --- |
| `BVxxx` / 视频页链接 | `view` 接口：有 `ugc_season` → 展开合集全部集；否则 `pages.length>1` → 展开全部分P（每集带自己的 `cid`）；否则单集 |
| `space.../collectiondetail?sid=` | `x/polymer/web-space/seasons_archives_list`（分页拉全） |
| `space.../seriesdetail?sid=` | `x/series/archives` |
| 收藏夹 / `medialist` | 明确报错（需要登录 Cookie） |

抓取单集内容：`view`（简介）+ `x/tag/archive/tags` + `comment.bilibili.com/<该集cid>.xml`（弹幕 ≤120）+ `x/v2/reply`（热评 ≤20）。
