# 后端实施计划（按用户 Nest 脚手架）

> 2026-12-07 · 供用户确认后再动工。脚手架 = backend/lesson-assistant（NestJS 12，ESM nodenext、strict、vitest、oxlint/prettier、.js 后缀导入、spec 同目录）。本文件只做规划，不含代码改动。

## 1. 目标

把 web/server.mjs（旧零依赖面板后端）的能力按脚手架规范实现到 backend/lesson-assistant，成为控制台的唯一后端：
- API 契约与旧实现逐字段一致（前端 src/types.ts 是契约依据）；
- 运行时数据目录不变（../.state、../知识地图、../笔记中心）；
- 生产环境静态托管 frontend/lesson-assistant/dist（43130 单进程双击即用）；
- 开发环境：前端 pnpm dev（43131，/api 代理）+ 后端 start:dev（43130）。

## 2. 文件与模块（脚手架风格）

```
backend/lesson-assistant/src/
├─ main.ts                    改造：PORT ?? 43130；NestExpressApplication；express.static(前端 dist) + 非 /api 回退 index.html
├─ app.module.ts              controllers/providers 汇总（替换 Hello World）
├─ core/paths.ts              路径常量（工作区根、manualsDir、.state 等）
├─ core/shared-loader.ts      动态 import ../shared/*.mjs 的统一封装（notes-core/bili/highlight）
├─ state/
│  ├─ state.service.ts        控制文件读写/心跳/前台窗口读取/poll.log 解析/快照/导入摘要/withEnginePaused（自 server.mjs 移植）
│  ├─ state.controller.ts     GET /api/state · POST /api/control · POST /api/engine/start · GET /api/foreground · @Sse('/api/events')
│  └─ state.service.spec.ts   控制文件读写、快照字段、导入摘要（临时目录 fixture）
├─ notes/
│  ├─ notes.service.ts        edit/recategorize/delete/redeliver（写前暂停引擎、写后恢复）
│  ├─ notes.controller.ts     GET/POST /api/notes/:id
│  └─ notes.service.spec.ts   用 fixture 手册验证 edit/recategorize 写路径
├─ import/
│  ├─ import.service.ts       resolve（bili 解析+已导入标记+默认勾选）、start（写 import-job.json，截断上限）、cancel
│  ├─ import.controller.ts    POST /api/import/resolve|start|cancel
│  └─ import.service.spec.ts  job 文件写入与截断逻辑（bili 解析用 mock）
├─ logs/
│  └─ logs.controller.ts      GET /api/logs?kind=poll|delivery|engine
├─ common/origin.guard.ts     POST 只接受 127.0.0.1/localhost Origin
└─ （删除样板的 getHello 及对应 spec；e2e 改造为打 /api/state）
```

## 3. 关键实现约定（从旧实现继承，不得改变行为）

- 控制文件：.state/app-control.json 面板单写者；后端只读+校验（enabled/pollIntervalMs 5-120s/stablePolls 1-5/bridgePollMs 2-60s/serialization/requests 已执行项回收）。
- 心跳：.state/engine.json 只读（桥接写）；超 20s 判桥接离线。
- 串行化：改笔记前若心跳新鲜且 enabled → 写 enabled=false → 等 applied.enabled=false（≤12s）→ 写 → 恢复 enabled。
- 快照字段：at/control/engine/engineOnline/state/foreground/events/pipeline/import/notes/env（与旧版逐字段一致；env 里 python/md2docx 探测用 shared/notes-core 的 findPython/resolveMd2docx）。
- 前台读取：spawn powershell 执行 ../web/poll-fg.ps1（全 ASCII），结果写文件避免编码问题。
- 复用 shared：notes-core（分块/编辑/改学科/台账/docx）、bili（解析/枚举/抓取）、highlight（归一化）——动态 import，不复制逻辑。

## 4. 路由表（契约，前端已按此实现）

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | /api/health | 探活 |
| GET | /api/state | 全量快照 |
| GET | /api/events | SSE，3s 周期推快照 |
| POST | /api/control | 部分更新控制文件 |
| POST | /api/engine/start | 启动 DSH Desktop（已跑则返回 already） |
| GET | /api/foreground | 强制刷新前台窗口读取 |
| GET | /api/notes/:id | 单篇全文（id=学科#归一化标题，URL 编码） |
| POST | /api/notes/:id | edit/recategorize/delete/redeliver |
| POST | /api/import/resolve | 解析链接→集列表（含 imported/defaultSelected/limits） |
| POST | /api/import/start | 写导入任务（默认上限 20，硬顶 60） |
| POST | /api/import/cancel | 给任务打 cancel |
| GET | /api/logs | kind=poll|delivery|engine，尾 200 行 |

## 5. 测试与验收

- 脚手架自带 vitest/oxlint/prettier：单测与代码同目录（见 §2 的 spec 清单），e2e 打 /api/state。
- 沿用 docs/约定-后端重构阶段.md 的 T1–T9（构建/契约 diff/控制热改/笔记写路径/导入/SSE/静态托管/快捷方式/回归）。
- 完成后跑 scripts/verify-app.mjs + 三个 test 脚本（导入/控制面/高亮）回归。

## 6. 提交纪律（git）

- push 禁止；只 commit。
- 建议 commit 拆分：① 模块骨架与路径/加载器 ② state 移植+spec ③ notes 移植+spec ④ import 移植+spec ⑤ logs+origin 校验 ⑥ main 静态托管与切换。每个 commit 可独立通过 tsc。
- 本轮先提交「插件恢复 + .gitignore/数据去跟踪」两个 commit（不 push）。

## 6.1 提交进度（2026-12-07 晚更新）

| commit | 内容 | 状态 |
| --- | --- | --- |
| af059c4 | ① 模块骨架+state 域（6 单测+e2e） | ✅ |
| 2415c2b | docs：open questions 答复与进度 | ✅ |
| 24866f5 | ③ notes 域（9 单测） | ✅ |
| 187272d | ④ import 域（12 单测） | ✅ |
| 6ca0ded | ⑤ logs+origin 校验（8 单测） | ✅ |
| （frontend/main+plugins） | 前端 naive-ui 按需引入（Q4=B，chunk 1.45MB→724.7KB） | ✅ 阶段3 |
| （backend/main+paths） | ⑥ main 静态托管 frontend/dist+SPA 回退；前台脚本路径迁 scripts/ | ✅ 阶段3 |
| （ops+docs） | ⑥ launch.vbs 重写指向 dist\main.js、停旧面板、web/ git mv 归档 legacy/、桌面快捷方式重建、verify-app 与全部文档更新 | ✅ 阶段3 |

- 阶段2 全绿：pnpm build 通过、35 单测、lint 0/0、e2e 通过、43132 实机 smoke（/api/state、/api/logs 200 行、/api/notes 真实 id 命中与 404、/api/import/resolve BV1TD4y137mP?p=2 → 64 集 defaultSelected=[2]、跨站 origin 403「拒绝跨站写入」）。

## 7. 暂不确认项（请在确认时一并答复）

- Q2 旧 web/ 退役方式（归档 legacy/ 或删除或停用）；
- Q3 运行形态（生产 43130 托管为主 or 开发双进程为主；影响 launch.vbs）；
- Q4 前端 naive-ui 全量（现状）还是按需引入；
- Q6 阶段3 端口切换由谁执行。
