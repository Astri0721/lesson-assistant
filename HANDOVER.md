# 课程助手 · 交接文档（Handover）

> 更新时间：2026-12-07。本文档面向「前端迁移 + 后端重构」的下一阶段工作。

## 1. 项目是什么

课程助手 = 用 B 站看课，自动做三件事：

1. **实时检测 + 知识总结**：dsh-video-coursemap 插件每 15s 读前台窗口标题 → 新视频 → 抓简介/弹幕/热评 → LLM 总结 → 写「学科学习手册」；
2. **学科分类 + 知识地图**：按关键词归学科；旧学科更新手册、新学科自动建手册 + Word；
3. **笔记投递**：dsh-course-notes 桥接插件把新笔记投递成**新会话**（de_session），并把单篇笔记落「笔记中心」。

加上一个**控制台**（本迁移的主角）：开关/轮询参数热改、实时观察流水、笔记管理（改学科/改正文/删除/重投递）、**批量导入**（粘贴合辑链接逐集补笔记）、日志。

## 2. 目录结构

```
E:\课程助手\
├─ frontend\lesson-assistant\     ←【新】Vue3 + TS + naive-ui + pinia 前端（已迁移完成）
│  ├─ src\{App.vue, main.ts, styles.css, types.ts, api.ts}
│  ├─ src\stores\app.ts           pinia：快照/笔记选择/导入状态，SSE 驱动
│  ├─ src\utils\md.ts             Markdown 渲染（表格/🟡️高亮/LaTeX/列表/围栏）
│  ├─ src\views\{Overview,Poll,Summary,Notes,Import,Settings}View.vue
│  └─ dist\                       生产构建产物（已构建通过）
├─ backend\lesson-assistant\      ←【新】用户 nest 脚手架（NestJS 12，唯一标准，见 §6）
│  ├─ src\{main,app.module,app.controller,app.service}.ts   脚手架样例（待改造为面板 API）
│  ├─ test\app.e2e-spec.ts        e2e（vitest）
│  ├─ nest-cli.json / AGENTS.md / tsconfig.json（ESM nodenext、严格 TS、vitest、oxlint/prettier）
│  └─ 依赖已安装（node_modules ✓，@nestjs/* ^12）
├─ web\                            ←【旧】零依赖 Node 面板（server.mjs + public/index.html），仍在线，后端验收后退役
├─ plugin\dsh-course-notes\       ←【引擎侧】桥接插件 0.3.4（DSH host 插件）
├─ shared\                         ← 共用模块（纯 ESM 零依赖，前后端都 import）
│  ├─ notes-core.mjs              笔记分块/重建/改学科/台账/docx 重生成
│  ├─ bili.mjs                    B站链接解析/合辑·分P 枚举/单集抓取（按各自 cid）
│  └─ highlight.mjs               ==🟡️高亮== 行级归一化
├─ patches\md2docx.py             Markdown→Word（表格/黄高亮/等宽公式）
├─ scripts\                       apply-patches.mjs / verify-app.mjs / test-*.mjs
├─ docs\面板API.md                面板 API 与文件契约
└─ 知识地图\ / 笔记中心\ / .state\   运行数据
```

## 3. 迁移进度状态

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 前端（naive-ui） | ✅ 已完成 | 六页签全实现；vue-tsc 通过；vite build 产出 dist |
| 后端（NestJS） | ✅ 阶段2 完成（notes/import/logs+origin） | commits 24866f5(notes) 187272d(import) 6ca0ded(logs+origin)；35 单测全绿、lint 0/0、e2e 过；43132 实机 smoke 全过（state/logs/notes GET/import resolve 真实解析/origin 403）。剩阶段3：静态托管 frontend/dist + launch.vbs 切换 + web/ 归档 legacy/ |
| 前端 naive-ui 按需 | ⬜ 待做（Q4=B） | 用户选定按需引入，切换生产构建前重构 |
| 插件恢复 | ✅ 全部恢复 | 三插件重装完毕+补丁重放；重启后验证全绿（桥接心跳、coursemap 10 学科、sessionEnabled=true） |
| git | ✅ 6 个 commit | .gitignore/去跟踪、docs、后端阶段1、notes、import、logs+origin；remote 存在但 **push 禁止** |
| 旧面板 web/ | 🟢 仍在运行 | 43130 继续服务，NestJS 验收通过后再切换 |
| 引擎侧 | ✅ 逻辑在库 | 桥接 0.3.4 源码、coursemap 补丁（apply-patches）、md2docx 均在仓库内，重装后可一键重放 |
| 桌面快捷方式 | 🟢 暂指向旧面板 | 后端切换后更新 launch.vbs（§7） |

## 4. 用户给的关键约定

1. **前端用 naive-ui**（已装 2.45.3）；Vue 3.5 + TS + pinia。
2. **后端用 NestJS**。
3. **包管理用 pnpm**；需要新依赖**先找用户**。
4. 迁移顺序：先前端后后端。
5. **不要一次性全做完——分阶段交付，每阶段给 handover/README + todo**。
6. **git 纪律（2026-12-07 新增，强制）**：push 禁止、永远不执行；每次完工只 commit；工作量大可拆多个 commit；.gitignore 必须覆盖依赖/构建产物/运行数据（已建）。
7. **后端以用户 nest 脚手架为唯一标准**（backend/lesson-assistant：NestJS 12、ESM nodenext、严格 TS、vitest、oxlint/prettier、相对导入带 .js、spec 与代码同目录）；先规划经用户确认后再动工。

## 5. 前端已交付（frontend/lesson-assistant）

- 六页签：概览 / 实时轮询 / 实时总结 / 笔记管理 / 批量导入 / 设置·日志，功能对齐旧面板。
- 端口：dev `pnpm dev` → 43131（strictPort），`/api` 代理到 43130；生产由后端静态托管 dist。
- API 契约与旧 server.mjs 完全一致（src/types.ts 按实际响应写），后端重构不得改契约。
- Markdown 渲染 src/utils/md.ts：表格 / `==🟡️==` mark / 行内与块级公式 / 列表 / 围栏，先转义再包标签。
- 状态：pinia + EventSource('/api/events') 每 3s 全量刷新。

## 6. 后端 NestJS（以用户脚手架为唯一标准）· 待做清单

**脚手架事实（backend/lesson-assistant，2026-12-07 用户 nest 新建，依赖已装）**：
- NestJS 12；package.json "type":"module" + tsconfig module/moduleResolution: nodenext、strict:true；相对导入必须带 .js 后缀；import.meta.dirname 代替 __dirname；根 tsconfig rootDir "."。
- 测试：vitest（npm test / test:e2e），单测与代码同目录 *.spec.ts；lint 用 oxlint、格式化 prettier。
- 现有文件是样例（main.ts 监听 process.env.PORT ?? 3000，AppController 返回 Hello World）。改造时保留其结构与风格。
- AGENTS.md（脚手架自带）要点：优先用 Nest 官方包；改什么行为就配什么测试。

**待做清单（按序，动工前先给用户过计划）**：
1. ✅ 规划确认：路由表/服务拆分/端口（沿用 43130）/静态托管（express.static frontend/dist + 非 /api 回退 index.html，用 @nestjs/platform-express 的 adapter 拿 express 实例）。
2. ✅ 移植 web/server.mjs 逻辑到 service 层（复用 shared/*.mjs 动态 import，不复制逻辑）：控制文件/心跳/前台读取/poll.log 解析/快照/导入摘要/withEnginePaused。
3. ✅ controllers：app（/api/state、/api/control、/api/engine/start、/api/foreground、@Sse('/api/events')）+ notes（/api/notes/:id）+ import（/api/import/resolve|start|cancel）+ logs（/api/logs）。
4. ✅ POST Origin 校验（127.0.0.1/localhost，OriginGuard）。
5. ✅ 测试：35 个单测（state 6 + notes 9 + import 12 + origin 5 + tailText 3）+ e2e；lint 0 警告 0 错误。
6. ⬜ pnpm build && pnpm start:prod → 43130 出 naive-ui 控制台 → 按 T 系列验收。
7. ⬜ 切换：更新 web/launch.vbs 指向新后端 → 重启面板 → 桌面快捷方式不变。
8. ✅ web/ 退役方式已定（Q2=A）：归档 legacy/ 保留。

## 7. 关键机制速查

| 机制 | 要点 |
| --- | --- |
| 开关/参数热改 | app-control.json（面板写）→ 桥接 2s 读 → loader 热改 coursemap 配置；值没变不提交 |
| 生效值回读 | engine.json（桥接写 5s 心跳）；超 20s 无心跳=桥接未加载 |
| 投递去重 | 台账主键 = 学科 + 归一化标题（不是内容哈希） |
| 批量导入 | import-job.json（面板写）→ 桥接串行执行 → import-status.json；两次分类判 false 也按「未分类」导入，永不丢课 |
| 改笔记串行化 | 写前 enabled=false 等 applied 生效（≤12s）→ 写 → 恢复 |
| Word 转换 | patches/md2docx.py，python 运行时读取，改完立即生效 |
| 分块规则 | 以 `## 标题` 开头 + 空行 `---` 分隔；改动要同步 shared 与插件两侧 |

## 8. 踩过的坑（接手必读）

1. DSH 按 package.json version 缓存插件模块：同版本 remove+add 不换新代码 → 改插件必须升版本号。
2. String.replace 的 $' 与 $$ 是替换模式：新文本含 $LaTeX 时必须用函数替换 replace(a, () => b)。
3. tools.read 读大文件会截断/重复：整文件重写前核对 totalLines；大文件用 tools.edit 或 node:fs。
4. 写 frontend 目录下已存在文件会 EIO（被 vite/watch 锁）：用 .state/fe-stage 暂存 + node copyFileSync 管线。
5. .ps1 不能含中文（PS5.1 无 BOM 按 ANSI 解码）；测试用 node fetch，别用 PowerShell 发中文 JSON。
6. 不要批量杀 node.exe（会杀 DSH 运行时 worker）。
7. coursemap 源码里 mermaid 围栏是转义反引号，补丁锚点要原样匹配。
8. LLM 偶发只吐 reasoning 无正文（chunk 分布 reasoning-delta + finish 无 text）：重试恢复，日志记 chunk 分布。
9. 永远只跑一个 DSH 宿主（多实例会互踩台账/心跳）。