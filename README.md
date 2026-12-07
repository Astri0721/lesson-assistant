# 课程助手 · B 站课程实时总结 + 学科知识地图 + 笔记自动交付新会话

一句话：**看着 B 站上课，笔记自己长出来，并且自动开一个新会话把整篇 Markdown 笔记递到你眼前。**

本应用不重写任何第三方插件，而是把两个现成插件接成一条流水线：

| 环节 | 由谁负责 | 说明 |
| --- | --- | --- |
| 实时检测前台 B 站视频、抓简介/字幕/弹幕/热评、LLM 总结、学科分类、生成知识地图 | **dsh-video-coursemap 2.0** | 每 15s 轮询前台窗口标题；新视频才处理，已处理的静默；旧学科更新手册、新学科新建手册 |
| 新建会话、把笔记投递到对话框、改会话名、网页通知 | **dsh-memory-evolve**（`de_session` / `de_channel_send`） | spawn 出的会话与手工新建同构（系统提示词/工具/记忆快照/持久化，左侧会话列表可见可接管） |
| 把「笔记文件」变成「新会话里的一条消息」 | **dsh-course-notes**（本工作区新增的桥接插件） | 监听手册变化 → 按标题幂等识别新笔记 → 落单篇笔记 → 调 `de_session spawn` |

**功能对照**

- 功能一（实时检测 + 内容总结 + 知识地图）：coursemap 负责；本应用把输出目录收进工作区（`知识地图/`），并修好了它一直失败的 Word 输出。
- 功能二（学科分类：已有学科更新、新学科建手册）：coursemap 负责（LLM 按标题 + 关键词分类，并传入已有学科列表保证一致）。
- 最终功能（Markdown 学习笔记放进新会话的对话框）：**dsh-course-notes** 负责。

## 目录

```
E:\课程助手\
├─ 知识地图\                      coursemap 输出（outputDir）
│  ├─ 课程总览.docx
│  ├─ <学科>\学习手册.docx
│  └─ .state\
│     ├─ state.json               学科 / 已见视频 / 去重表
│     ├─ manuals\<学科>.md        笔记源（每节课一段，以 "## 视频标题" 开头）
│     ├─ manuals\index.md         课程总览 Markdown 源
│     ├─ poll.log                 前台窗口观察 / 分类 / 抓取调试日志
│     └─ manuals-backup-<ts>\     dedupe 脚本的备份
├─ 笔记中心\<学科>\<YYYYMMDD-HHmm>-<视频标题>.md   单篇可读笔记（带 YAML 头）
├─ .state\
│  ├─ delivered.json              交付台账（主键 = 学科 + 归一化标题）
│  └─ delivery.log                每轮交付明细
├─ plugin\dsh-course-notes\       桥接插件（package.json / lib\index.js / README.md）
├─ scripts\
│  ├─ dedupe-manuals.mjs          清理历史重复笔记块（默认 dry-run）
│  └─ verify-app.mjs              离线自检
├─ web\                           控制台（前端页面 + 本地服务，见下）
│  ├─ server.mjs                 零依赖 HTTP + JSON API + SSE
│  ├─ public\index.html          单页面板（概览/实时轮询/实时总结/笔记管理/设置）
│  ├─ poll-fg.ps1                读取前台窗口（仅 ASCII，PS5.1 编码坑）
│  └─ launch.vbs                 桌面快捷方式的入口（无窗口起服务 + 开浏览器）
├─ shared\notes-core.mjs         笔记核心（分块/重建/改学科/台账/docx），面板与脚本共用
│  └─ bili.mjs                    B站链接解析 / 合辑·分P 枚举 / 单集抓取（批量导入用）
└─ docs\学科词典.md               学科 ↔ 关键词参考
```

## 一次性的环境准备（本机已执行，重装时照做）

1. **修 Word 输出（关键）**：coursemap 用本机 Python 调 `scripts/md2docx.py`，缺 `python-docx` 时**每轮都会抛错**，而它抛错发生在「笔记已追加、状态未保存」之间，会导致同一个视频被反复追加（本机历史：91 块里 81 块是重复的）。

   ```powershell
   & "D:\Python 2026\Python\python.exe" -m pip install python-docx --disable-pip-version-check
   ```

2. **迁移历史状态**（保留已分类的学科与已见视频，避免重看时重复生成）：

   ```powershell
   Copy-Item -Recurse "C:\Users\13914\课程知识地图\.state" "E:\课程助手\知识地图\.state"
   ```

3. **安装桥接插件**（file: 规格，装进 web profile）：

   ```powershell
   dsh plugin --profile web add "file:E:\课程助手\plugin\dsh-course-notes"
   ```

4. **挂载插件行 + 把 coursemap 输出目录指到工作区**：编辑 `C:\Users\13914\.dsh\profiles\web\cordis.patch.yml`

   ```yaml
   - id: dsh-video-coursemap
     config:
       outputDir: 'E:\课程助手\知识地图'
       pollIntervalMs: 15000
       fetchContent: true
   - insert:
       - id: dsh-course-notes
         name: dsh-course-notes
         config:
           manualsDir: 'E:\课程助手\知识地图\.state\manuals'
           notesDir: 'E:\课程助手\笔记中心'
           deliverCwd: 'E:\课程助手'
           pollMs: 8000
           deliverEnabled: true
           deliverExisting: false
           maxDeliverPerPoll: 1
           notifyWeb: true
   ```

   > ⚠️ 不要在这里再 `insert` 一次 `dsh-video-coursemap`（它的 bundle 补丁已 insert 过，重复 id 会让 loader 报错）。

5. **打开 memory-evolve 的「会话编排」**（`de_session` 才会注册）：

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:43120/memory-evolve/api/config -ContentType 'application/json' -Body '{"patch":{"sessionEnabled":true}}'
   ```

   GUI 等价路径：Memory Evolve 面板 → 设置 → 配置 → 勾选「会话编排」。
   接口不可用时退化为写 `C:\Users\13914\.dsh\memories\plugin-state.json` = `{"sessionEnabled": true}` 后重启 DSH。

6. **重启 DSH**（host 插件模块有缓存，不重启不生效）。

## 日常怎么用

1. 用浏览器打开 B 站视频课程，**保持视频页在前台**（coursemap 只读前台窗口标题；后台/最小化不识别）。
2. 看满约 30 秒（默认 15s 轮询 × 2 次稳定确认）——它自己开始抓内容、分类、写手册。
3. 几秒后：左侧会话列表出现新会话 **「课程笔记 · <视频标题>」**（别名 = 学科），首条消息就是完整 Markdown 笔记 + 2 行任务说明，AI 回 3~5 行导读（3 个要点 + 1 个追问建议）。
4. 同时 `笔记中心\<学科>\` 多一份单篇 `.md`，`知识地图\<学科>\学习手册.docx` 更新；网页右上角会有站内通知。

**手动补交付 / 回灌历史**

- 历史笔记想补开会话：工具 `course_notes_deliver`，参数 `{ "mode": "all", "limit": 2 }`（也可用 `subject` / `title` 精确挑选）。
- 看交付状态：`course_notes_status`；看 coursemap 状态：`course_map_status`。
- 立即触发一次检测（不等轮询）：`course_map_scan`（可传 `title` 指定视频标题）。

## 控制台（前端页面，重点）

**打开方式**：双击桌面 **「课程助手」** 快捷方式（不启动 DSH 也能进）；或手动 `cd backend\lesson-assistant && node dist\main.js`；地址 `http://127.0.0.1:43130`（同一端口托管前端页面与 API）。
面板只监听 `127.0.0.1`，无账号、无外网暴露；POST 会拒绝跨站来源。

**五个页签**

| 页签 | 能看到什么 | 能改什么 |
| --- | --- | --- |
| 概览 | 学科数/笔记数/已交付/基线失败数、检测间隔、各学科 Word 产出与更新时间、台账统计 | — |
| 实时轮询 | 当前前台窗口（进程+标题）、最近 40 条观察与处理流水（检测/分类/抓取 bvid+弹幕+评论/错误） | 检测间隔 5–120s、连续稳定次数 1–5、桥接扫描间隔 2–60s（**热生效，不重启**） |
| 实时总结 | 本节课五阶段流水线（检测→分类→抓取→总结写手册→投递新会话）+ 最新笔记 Markdown 预览 | 一键在笔记管理中打开 |
| 笔记管理 | 按学科分组的笔记列表、正文编辑器 + 预览 | 改正文、改学科（含新建学科）、删除、重新投递到新会话 |
| 设置/日志 | 路径与 python 探测、`engine.json` 实时快照 | poll.log / delivery.log / engine.json 查看 |

**运行三态（状态条颜色）**

| 状态 | 含义 | 能做什么 |
| --- | --- | --- |
| 🟢 运行中 | DSH 在跑且开关开启 | 检测 → 总结 → 投递；可改参数 |
| 🟡 已暂停 | DSH 在跑但开关关闭 | coursemap 的轮询空转（`observeOnce` 首行直接 return）：**不抓取、不调 LLM、不写笔记** |
| 🔴 引擎离线 | DSH 没开 | 看/改笔记、调参数（写入控制文件）；点「启动引擎」拉起 DSH |

**开关（右上大开关）语义**

- 开 → 控制文件 `enabled: true` → 桥接插件 2s 内把 `enabled: true` 热写进 coursemap 配置 → 恢复检测。
- 关 → 同上但为 `false`：coursemap 的空观察什么都不做，`course_map_scan` 工具也会直接返回「Agent 未启用」。
- 关闭状态在 DSH 重启后**不会回弹**：桥接插件启动即同步一次控制文件。

**手动改笔记会同步哪些东西**（面板自动完成）

改正文 → 学科手册块 → `笔记中心` 单篇 → 台账（标记 delivered，避免重复投递）→ 该学科 Word；
改学科 → 前两项加：`state.json` 的 subjects/videos、另一份手册（不存在则新建）、`笔记中心` 目录迁移、台账键搬移、两份 Word + `课程总览.docx`。
**写入前若桥接心跳新鲜（引擎真的在用），面板会先把引擎暂停再改，改完恢复**——避免与 coursemap 的整文件原子写打架（可在控制文件里 `serialization: false` 关掉）。

**控制文件契约**（面板写 → 桥接读）`.state\app-control.json`

```json
{ "version": 1, "updatedAt": 0, "enabled": true, "pollIntervalMs": 15000, "stablePolls": 2,
  "bridgePollMs": 8000, "deliverEnabled": true, "serialization": true,
  "requests": [{ "id": "r-…", "type": "redeliver", "subject": "…", "title": "…" }] }
```

**心跳契约**（桥接写 → 面板读）`.state\engine.json`：`alive / ts / coursemap{entryFound,enabled,pollIntervalMs,stablePolls,outputDir} / applied{enabled,pollIntervalMs,at} / bridge{…} / done[] / cordisYmlGuard`。
超过 20s 不刷新即视为「桥接未上报」，面板会提示只能改控制文件。

**生效时延**：改检测间隔/开关后约 **7–8 秒**生效（coursemap 要重跑一次 apply 重建 docx ≈3–4s，桥接心跳 5s 刷新）；面板顶部「生成：开启（引擎生效：开）」把**期望值**和**引擎实际生效值**分开显示，不用猜。

**技术要点（为什么这样实现）**

- 官方**没有**运行时启用/停用插件的 API（`pluginInventory` 明确只读），所以开关走 coursemap 自己的 `enabled` 配置项；写它是用 cordis loader 的 `Entry.update({config})` → `fiber.update(config, true)` 热重跑插件，**不重启**。
- 每次配置热更新会让 coursemap 重跑一次 `apply()`（重建定时器 + 重建 docx，约 1–4s），所以桥接**只在值真的变了才提交**（幂等去抖）。
- 桥接会快照 `profiles\web\cordis.yml`，一旦发现被 loader 写回（会与 bundle 补丁的 `insert` 冲突、导致下次启动报重复 id）立即恢复并记 `restored`。

## 批量导入（课程合辑 / 分P 逐集补笔记）

面板「批量导入」页签：**粘贴链接 → 解析出全部集 → 勾选要补的集 → 开始导入**。适合「这套课有一百集，我只看过两集」的情况。

**支持粘贴**

| 输入 | 展开成 |
| --- | --- |
| `BV1TD4y137mP` 或 `bilibili.com/video/BV...` | 单集；若是**多分P**则展开全部分P；若属于**合集**（ugc_season）则展开整个合集 |
| 同上 + `?p=3` | 同上，并默认只勾选第 3 集 |
| `space.bilibili.com/<mid>/channel/collectiondetail?sid=<id>` | 空间「合集」全部视频 |
| `space.bilibili.com/<mid>/channel/seriesdetail?sid=<id>` | 空间「系列」全部视频 |
| 收藏夹 / 稍后再看 / `medialist` 播放列表 | 暂不支持（接口要登录 Cookie），会明确报错 |

**每集做什么**（与「看视频自动记录」同源，但更准）

1. 按**该集自己的 cid** 抓弹幕（分P 也准）、按 aid 抓热评、取简介与标签；
2. LLM 分类（沿用已有学科，新学科自动建手册）；
3. LLM 生成 Markdown 笔记（核心知识点 / 弹幕与评论焦点 / mermaid 思维导图）；
4. 追加进学科手册 + `state.json` + `笔记中心` 单篇；**默认台账记 `baseline`，不自动开新会话**（想开就在面板勾「导入后自动投递」）。

**执行特性**：串行一次一集（每集约 20–60 秒）；导入期间**后台前台检测临时挂起**（防手册并发写）；每 5 集重建一次 Word，结束时再重建并刷新课程总览；可「取消」（当前这一集跑完就停）；进度与逐集结果在面板实时显示。

> ⚠️ 分P 的本质：一个 bvid 下有 N 个 cid。coursemap 自动记录时固定取第一分P 的 cid，所以「看 P9 也会记成 P1 的弹幕」；批量导入走自己带 cid 的抓取路径，**分P 笔记比自动记录更准**。

**额度自控**：面板默认「本次最多 20 集」（上限 60）；链接不带 `?p=N` 时对多分P 默认只勾 P1，避免手滑一次烧掉一百集。

## 笔记结构约定（三项增强）

所有生成的笔记（前台自动检测 + 批量导入）都遵守同一结构：简介 → **核心知识点**（多层）→ **本章节重点公式** → **表格与结构图**（可选）→ **弹幕与评论讨论焦点** → **思维导图**（mermaid mindmap）。

| 增强 | 约定 | 渲染 |
| --- | --- | --- |
| 表格 / 关系图 | 表格化信息用 Markdown 管道表（竖线 `|` 分列、第二行 `---` 定义表头）；复杂关系图放 mermaid flowchart/graph 代码块 | 面板预览渲染成表格；Word 里是原生表格；mermaid 在 Word 里是等宽代码文本 |
| 重点公式 | 「`### 本章节重点公式`」小节，每条 `- **公式名称**：$LaTeX$`（行内 `$…$` 或块级 `$$…$$`），不引用例题编号 | 面板/Word 以等宽文本展示（不做数学排版）；源 md 可用 Obsidian/Typora 真排版 |
| 重点概念高亮 | 正文里用 `==🟡️概念或关键句==` 标记**性质/优缺点/解题方法/口诀/易错点**（不含定义和原理），`==` 成对、不跨行 | 面板黄色高亮；Word 黄色高亮 + 加粗 |

**生效条件**：提示词驻留在 DSH 内存里，改动后需**重启 DSH**；`md2docx.py`（Word 转换）是运行时读取，改动**立即生效**。补丁都沉淀在 `patches/` + `scripts/apply-patches.mjs`（幂等，coursemap 被升级重装后跑一次即可重放）。
## 自检

```powershell
# 手册去重（默认只报告，加 --apply 才改写并备份）
node scripts\dedupe-manuals.mjs
node scripts\dedupe-manuals.mjs --apply

# 整体自检：目录 / 插件导出 / 笔记块 / 台账覆盖率 / python-docx / profile 补丁
node scripts\verify-app.mjs
```

## 配置项（桥接插件）

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `manualsDir` | `<home>\课程知识地图\.state\manuals` | 笔记源目录（本应用配到 `知识地图\.state\manuals`） |
| `notesDir` | `<home>\课程笔记` | 单篇笔记落地目录 |
| `stateDir` | `<notesDir>\..\.state` | 台账与日志 |
| `deliverCwd` | `<notesDir>\..` | 新会话工作目录 |
| `pollMs` | 8000 | 扫描间隔 |
| `settleMs` | 1500 | 手册 mtime 太新就跳过本轮（避免读到写入中途态） |
| `deliverEnabled` | true | 自动交付总开关（关掉只落笔记文件，仍可手动交付） |
| `deliverExisting` | false | 首次启动是否把历史笔记回灌成会话（默认只记 baseline） |
| `maxDeliverPerPoll` | 1 | 每轮最多开几个会话（防批量开会话） |
| `retryLimit` | 3 | 单份失败重试上限，之后置 gaveup 不再重试 |
| `notifyWeb` | true | 交付成功后发网页站内通知 |
| `sessionTitlePrefix` | `课程笔记 · ` | 新会话名称前缀 |
| `aliasFromSubject` | true | 用学科名做会话别名（≤10 字） |

## 排障

| 现象 | 原因 / 处理 |
| --- | --- |
| 手册里同一视频被重复追加 | 缺 python-docx 导致 coursemap 抛错（见上）；修好后跑 `dedupe-manuals.mjs --apply` 清理 |
| 新会话没出现 | ①memory-evolve「会话编排」没开（`de_session` 未注册）→ 看 `.state\delivery.log` 里的「de_session 不可用」；②桥接插件没加载 → `course_notes_status` 工具不存在，需重启 DSH |
| 视频没被识别 | 前台窗口不是浏览器/视频客户端；标题含「哔哩哔哩」被当搜索页跳过；标题 < 4 字；或已在 `state.json` 的 `seen` 里（会静默） |
| 只有标题级总结、没有弹幕/评论 | B 站搜索反查没匹配到视频（相似度 < 0.5）或抓取失败 → 看 `poll.log` 的 `bili fetch` 行，属静默降级 |
| 队列堆积 | `maxDeliverPerPoll=1` + `pollMs=8000`：一次连看很多课会排队慢慢交付；可调大或手动 `course_notes_deliver` |
| 改了插件代码不生效 | host 插件有模块缓存：`node_modules\dsh-course-notes` 是 pnpm 的硬链接**副本**（不是符号链接），改工作区源码后必须 `dsh plugin --profile web add "file:..."` 重装 + 重启 DSH |
| 面板打不开 | 端口被占用（`cd backend\lesson-assistant` 后 `PORT=43140 node dist\main.js` 换端口）或服务没起（看是否 `node` 在 PATH；scripts\launch.vbs 会尝试 `D:\Nodejs 2026\node.exe`） |
| 开关点了没反应 | 面板 `设置/日志 → engine.json` 看有无心跳：没有心跳 = 桥接插件没加载（需重启 DSH），此时设置只会写进控制文件 |
| 改了笔记但 Word 没变 | 面板「设置」里 python/md2docx 是否探测到；Word 被打开占用也会失败，Markdown 已经改好 |
| 状态条一直「引擎已启动，等待桥接心跳…」 | DSH 在跑但桥接没上报：检查 `plugin\dsh-course-notes` 是否已装进 profile（`dsh plugin --profile web add file:…`）并重启过 |
| 批量导入一直「已排队，等待引擎领取」 | 桥接插件还是旧版（无导入执行器）：重装 + 重启 DSH；或引擎没开 |
| 批量导入某集失败 | 「任务进度」里有逐集原因；常见是 B 站接口限流（等一会重试）或该集需要登录 |

### 阶段3 切换验收（2026-12-07，Nest 后端上线 43130 后实测）

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 前端按需引入构建 | ✅ | chunk 1.45MB → 724.7KB（gzip 209.8KB），vue-tsc 通过 |
| 后端静态托管 | ✅ | `/` 与 `/overview` 都回 `index.html`（title 课程助手控制台），assets 200 |
| 43130 切换 | ✅ | 停旧面板（node web\server.mjs）→ scripts\launch.vbs 隐藏拉起 `backend\lesson-assistant\dist\main.js`，/api/health 200 |
| API 回归 | ✅ | /api/state（10 学科、ledger 68）、/api/logs 200 行、/api/foreground、/api/import/resolve BV1TD4y137mP?p=2 → 64 集 defaultSelected=[2] |
| 跨站防护 | ✅ | POST /api/control 带 Origin http://evil.example.com → 403 |
| 旧面板归档 | ✅ | web/ 全部 git mv 到 legacy/web/；launch.vbs/poll-fg.ps1 迁到 scripts/ |
| 自检 | ✅ | `node scripts\verify-app.mjs` → 失败 0 / 警告 0 |

## 已知限制

- **只能识别前台浏览器窗口里的视频**（coursemap 既定行为）；后台播放、最小化、桌面客户端内嵌播放器不识别。
- 多数 B 站视频没有机器字幕，字幕是尽力抓取；评论匿名接口条数有限。这些都会静默降级，不影响主流程。
- 同一视频标题在同一学科下只交付一次（台账主键 = 学科 + 标题）；**刻意重学同一课**需手动 `course_notes_deliver { mode: 'all', title: '…' }`。
- 交付即开会话并跑一轮 AI 回复（等价替用户发一条消息），会产生 token 消耗；不需要时把 `deliverEnabled` 关掉。

## 回滚

- 停桥接：`cordis.patch.yml` 里那行加 `disabled: true`（或删掉）→ 重启 DSH。
- 卸载插件：`dsh plugin --profile web remove dsh-course-notes`。
- 手册回滚：`知识地图\.state\manuals-backup-<ts>\` 覆盖回 `manuals\`。
- 输出目录回滚：删掉 `- id: dsh-video-coursemap` 那段 config 覆盖 → 回到 `C:\Users\13914\课程知识地图`。
- 关会话编排：Memory Evolve 设置里关掉「会话编排」，或 `POST /memory-evolve/api/config {"patch":{"sessionEnabled":false}}`。

## 验收记录（2026-11-22，重启 DSH 后实测）

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| coursemap 输出目录切到工作区 | ✅ | `course_map_status` → `E:\课程助手\知识地图` |
| Word 输出恢复 | ✅ | 启动即重建 `课程总览.docx`(36KB) / `网络安全\学习手册.docx`(49KB) / `编程语言\学习手册.docx`(37KB) |
| 历史重复块清理 | ✅ | 91 → 10 块，备份 `.state\manuals-backup-20261122040705\` |
| 桥接插件加载 | ✅ | `course_notes_status` 可用；首轮 baseline 化 10 份历史笔记，`笔记中心` 落 11 份 .md |
| 功能二·新学科 | ✅ | 扫「李宏毅 机器学习 2023」→ 新学科 `机器学习`，自动生成 `机器学习\学习手册.docx`(37KB) |
| 功能一·真实内容总结 | ✅ | `poll.log`：`bvid=BV1TD4y137mP danmaku=150 comments=3`，笔记里出现弹幕相关要点（如「太酷了」评价） |
| 最终功能·投递新会话 | ✅ | 8s 内自动建会话 `session-7305a5a7…`，名「课程笔记 · 李宏毅 机器学习 2023」、别名「机器学习」、cwd `E:\课程助手` |
| 幂等 | ✅ | 再调 `course_notes_deliver{mode:'pending'}` → 「没有待交付的新笔记」；台账 11 条 = baseline 10 + delivered 1 |
| 自检 | ✅ | `node scripts\verify-app.mjs` → 失败 0 / 警告 0 |

### 控制台验收（2026-11-22 第二轮，重启 DSH 后实测）

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 桥接 0.2.0 控制面加载 | ✅ | `engine.json`：`entryFound=true`、`applied{enabled:true,pollIntervalMs:15000}`、`cordisYmlGuard=ok`、心跳 2s 内刷新 |
| 请求队列（重启前排队的手动投递） | ✅ | `delivery.log`：`手动重新投递成功 subject=机器学习 sessionId=session-72b69ad3…`；队列已被面板回收清空 |
| 轮询间隔热更新 | ✅ | 15s→30s 生效约 **7.9s**、回 15s 约 **7.3s**，`engine.coursemap.pollIntervalMs` 与 `applied` 同步，**未重启 DSH** |
| 开关关闭（需求 2） | ✅ | 关闭后 8.1s 引擎生效 `enabled=false`；`course_map_scan` 直接返回「Agent 未启用（config.enabled=false）」；4 份手册指纹**完全未变**、台账未变、`poll.log` **0 字节增量**（连前台观察都不做） |
| 开关恢复 | ✅ | 重新开启 7.1s 引擎生效 `enabled=true`，面板状态回到「运行中」 |
| 面板改笔记（真实环境） | ✅ | HTTP 200，`enginePaused=true`（写入前暂停引擎并等到生效）、Word 重建成功；写后自动恢复引擎（1.2s 回到 running） |
| 离线可用（需求 3） | ✅ | 面板独立进程 + 桌面快捷方式；DSH 关闭时仍能看/改笔记、调参数（写控制文件），并可用「启动引擎」拉起 DSH |
| 自检 | ✅ | `node scripts\verify-app.mjs` → 失败 0（含控制文件字段校验、心跳新鲜度、面板在线、解析一致性、Word/python 探测） |
