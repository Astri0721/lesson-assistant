# 课程助手

看 B 站课程时自动生成学习笔记、并能把老师给的复习资料整理成重点清单的桌面小助手：**DSH 插件负责看视频、抓内容、喊 AI 总结、开新会话和整理复习资料；这个 Electron App 负责控制台、批量导入、笔记管理、复习资料页和 DSH 环境安装向导。**

不需要 Python，也不再需要单独的本地 HTTP 后端。

## 它由什么组成

| 部分 | 位置 | 职责 |
| --- | --- | --- |
| 桌面 App | `src/`（Electron + Vite + Vue 3 + naive-ui + Pinia） | 默认深色的侧边导航控制台（首页/实时轮询/实时总结/笔记管理/批量导入/复习资料/设置/日志）；支持深浅主题、外观选项、命令面板和桌面通知；读写控制文件/心跳/台账；批量导入；笔记增删改；解析导入的复习资料；自动检测 DSH 并安装/配置插件 |
| 笔记桥接插件 | `plugin/dsh-course-notes` | DSH 里运行。监听学科手册 → 识别新笔记 → 落单篇笔记 → 调 `de_session` 新开 DSH 会话投递笔记；执行批量导入的工作文件；随包自带纯 JavaScript 的 Word 生成器 |
| 知识地图插件 | `plugin/dsh-video-coursemap`（随包内置的 coursemap 副本） | 每 15s 读前台窗口标题 → 识别 B 站视频 → 抓简介/字幕/弹幕/热评 → LLM 总结 → 写学科手册与 Word；首次安装复制到用户目录后再 link + 打补丁 |
| 会话编排插件 | `plugin/dsh-memory-evolve`（随包内置的 memory-evolve 运行文件） | 提供 `de_session` / `de_channel_send` 等全局工具，必须开启「会话编排」(`sessionEnabled: true`) |
| 复习资料插件 | `plugin/dsh-study-notes` | DSH 里运行。监听 `复习资料/jobs` 任务，调用当前 DSH 模型把资料整理成摘要、老师重点、公式、术语和易错点，结果写回 `result.json` 与 `meta.json` |

App 不再自己实现视频检测、LLM 总结和开新会话——这些仍由 DSH 里的插件完成；App 负责管家、面板、资料文件解析与任务编排。

桌面行为：启动后常驻系统托盘，左键单击/双击托盘图标显示主窗口，右键菜单可打开、隐藏或退出；点击窗口关闭按钮只是隐藏到托盘，后台轮询和导入任务会继续运行，只有从托盘菜单或系统退出才会真正关闭。侧边栏可切换浅色/深色主题；新笔记生成、投递结果、批量导入完成和复习资料整理结束会弹系统通知，点击通知跳到对应页面（设置页可关闭通知或发送测试通知）。

v0.6 学习闭环：复习资料页可根据 AI 整理出的重点生成单选题，直接作答、看解析、只练错题或清空记录；设置页可把知识地图/笔记中心/复习资料打包成 zip 备份并一键恢复（恢复前自动保存当前数据），四个 DSH 插件更新前自动备份旧版本，可回滚最近版本。开发模式使用独立的 `%APPDATA%\lesson-assistant-dev` 数据目录，不再和安装版抢单实例锁。

v0.5 界面：默认深色「战术终端」面板风格，浅色主题可随时切换；默认窗口 960×600，最小 800×520，会记住上次窗口大小和位置，适配约四分之一屏幕的小窗口；界面支持紧凑/舒适密度、侧栏折叠和终端效果开关（设置页 → 外观）。快捷键：`T` 切换深浅主题、`Ctrl+B` 折叠/展开侧栏、`Ctrl+K` 打开命令面板（输入 `>` 可进入本地终端模式，输入 `help` 查看命令）。侧栏 Logo 连续点击 10 次可切换警戒配色彩蛋；这些彩蛋不影响正常功能，也可在设置页关掉终端效果。

## 目录结构

```text
lesson-assistant/
├─ src/
│  ├─ main/                  Electron 主进程
│  │  ├─ index.ts            启动编排、3s 快照广播、通知对比与导航事件
│  │  ├─ window.ts           窗口创建、安全加固、窗口大小/位置记忆与关闭到托盘
│  │  ├─ ipc.ts              IPC handler 注册与共享校验
│  │  ├─ notifications.ts    系统通知与点击跳转
│  │  ├─ setup.ts            首次环境检查/DSH 插件自动安装编排
│  │  ├─ tray.ts             系统托盘
│  │  ├─ resources.ts        安装包内资源路径（插件/脚本/图标）
│  │  ├─ service.ts          控制文件/心跳/前台窗口/日志/快照/导入/笔记 业务
│  │  ├─ backup.ts           工作区 zip 备份与恢复（清单校验、恢复前安全备份、路径校验）
│  │  ├─ dsh.ts              DSH 环境检测、插件安装、cordis.patch.yml 配置
│  │  ├─ study.ts            复习资料服务：导入、解析队列、任务文件、快照、重试、出题/作答记录
│  │  ├─ study-parse.ts      DOCX/PPTX/PDF/图片/文本解析、OCR 与重点线索提取
│  │  ├─ patches.ts          coursemap 运行时补丁（提示词/高亮/脱离 Python 的 Word）
│  │  ├─ paths.ts            设置与各数据文件路径；v2 设置加载/备份迁移/原子写入
│  │  └─ resources/          poll-fg.ps1 前台窗口探测（纯 ASCII）与 ocr.ps1 图片文字识别
│  ├─ preload/index.ts       安全 IPC 桥
│  ├─ renderer/              Vue 3 界面（侧边导航：首页/实时轮询/实时总结/笔记管理/批量导入/复习资料/设置/日志）
│  │  ├─ src/components/     AppShell（侧栏/顶栏/主题）、CommandPalette、SetupGuide、AppIcon
│  │  ├─ src/navigation.ts   导航分组与页面元数据
│  │  ├─ src/composables/    useTheme（深/浅主题、密度、侧栏与终端效果）
│  │  ├─ src/stores/         Pinia 应用状态与设置/资料动作
│  │  └─ src/views/          八个页面，按页面懒加载
│  └─ shared/                共享模块：笔记核心、B 站抓取、高亮归一化、Markdown→Word、v2 设置/研究资料类型、IPC 契约与校验
├─ build/icon.ico, icon.png  应用图标（多尺寸 ICO 用于 exe/快捷方式/窗口/托盘，512px PNG 备用）
├─ plugin/dsh-course-notes/  桥接插件（源码 lib/index.js；shared/ 为构建生成物，不入库）
├─ plugin/dsh-video-coursemap/  coursemap 内置副本（安装时复制到用户目录再 link）
├─ plugin/dsh-memory-evolve/    memory-evolve 内置副本（只含运行文件，link 安装）
├─ plugin/dsh-study-notes/      复习资料插件（lib/index.js；shared/ 与 PDF worker 为构建生成物，不入库）
├─ scripts/build-plugin.mjs  把 src/shared 打成自包含 ESM 放进插件的 shared/
├─ tests/                    vitest 单测（设置迁移、IPC 校验、备份恢复、DSH 配置/回滚、服务契约、出题规范化）
├─ docs/学科词典.md          学科 ↔ 关键词参考（给 coursemap 提示词参考用）
├─ electron.vite.config.ts   Electron 三端构建配置
├─ electron-builder.yml      安装包/便携版配置（NSIS + portable）
└─ package.json
```

运行时数据默认放在 `文档\课程助手`（可在 App 设置里改）：

```text
课程助手/
├─ 知识地图/
│  ├─ 课程总览.docx
│  ├─ <学科>/学习手册.docx
│  └─ .state/
│     ├─ state.json          学科 / 已见视频 / 去重
│     ├─ manuals/<学科>.md   笔记源文件（每节课一段，## 标题 开头）
│     ├─ manuals/index.md    课程总览 Markdown
│     └─ poll.log            coursemap 日志
├─ 笔记中心/<学科>/<时间>-<标题>.md
├─ 复习资料/
│  ├─ items/<资料 id>/meta.json      资料状态、进度、学科、错误与提示
│  ├─ items/<资料 id>/document.json  解析后的文字、内容块、图片位置与重点线索
│  ├─ items/<资料 id>/result.json    AI 整理结果（摘要/重点/公式/术语/易错点）
│  ├─ items/<资料 id>/quiz.json      根据重点生成的单选题
│  ├─ items/<资料 id>/quiz-state.json 作答记录（选择、对错、时间）
│  ├─ items/<资料 id>/source.*       导入的原始文件
│  └─ jobs/<资料 id>.json            App 写给插件待任务（analyze 整理 / quiz 出题）
└─ .state/
   ├─ app-control.json       App 写 → 插件读（开关、间隔、投递开关、请求队列）
   ├─ engine.json            插件写 → App 读（5s 心跳，20s 不刷新视为离线）
   ├─ delivered.json         交付台账（主键 = 学科 + 归一化标题）
   ├─ delivery.log           交付日志
   ├─ import-job.json        批量导入任务（App 写 → 插件执行）
   └─ import-status.json     批量导入进度（插件写 → App 读）
```

App 自己的设置和日志在 Electron 用户数据目录：`%APPDATA%\lesson-assistant\settings.json` 和 `logs\app.log`（开发模式 `pnpm dev` 使用 `%APPDATA%\lesson-assistant-dev`，避免和安装版共用单实例锁）。设置文件当前为 **schema v2**（工作区/DSH 路径、通知开关、外观、窗口大小位置）；旧版设置首次启动自动迁移，原文件会先备份为 `settings.json.v1.bak`，原有资料目录不动；旧版的 `localStorage` 主题偏好也会在首次加载时迁移到新设置里。手动备份默认保存到 `%APPDATA%\lesson-assistant\backups\` 下的时间戳 zip，恢复前的安全备份为 `pre-restore-*.zip`；插件旧版本备份在 `%APPDATA%\lesson-assistant\plugin-backups\<key>\`。

## 环境要求

- Windows（当前只支持 Windows）
- Node.js `^22.18.0 || >=24.12.0`，包管理器 `pnpm`
- 当前自动配置需要可用的 `dsh` 命令和已初始化的配置目录，默认使用 Web 环境（`web`）。
- 四个插件已随安装包内置，首次配置不依赖 GitHub 下载；仅内置文件缺失时回退联网安装
- **不需要 Python / python-docx**（Word 由内置 JS 转换器生成）

**仅安装 DSH Desktop 的用户请注意**　现在可以在设置中选择「自动识别」或「DSH Desktop」。首次使用前请启动 Desktop 完成 profile 初始化，再完全退出并点「重新检测」。课程助手会使用 Desktop 随附的 `resources/runtime/cli/bin/dsh.cmd` 管理 `desktop` profile。真实 Desktop 版本和插件生效仍需按 [M3 验收](todo.md#m3)核对。

## 安装依赖、开发与构建

```powershell
pnpm install
pnpm dev          # 先打包插件共享模块，再启动 electron-vite 开发模式
pnpm test         # vitest 单测
pnpm type-check   # vue-tsc + 主进程/node tsc 类型检查
pnpm build        # 构建插件共享模块 + Electron 三端产物（out/）
pnpm pack         # 构建后用 electron-builder --dir 输出免安装目录（release/）
pnpm dist         # 构建安装包/便携版（NSIS + portable）
```

如果 Electron / electron-builder 下载很慢，可以先手动设置镜像再安装：

```powershell
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
pnpm install
```

或手动指定已下载的 Electron 压缩包/缓存路径，再运行 `pnpm build`、`pnpm pack`。

## 首次启动会自动做什么

1. 依次从已保存的「dsh 命令」、`DSH_CLI`、pnpm/npm 全局目录（含 `PNPM_HOME\bin`）和 `where.exe dsh` 寻找命令。Windows 遇到无扩展名的 `dsh` 时会查找同目录的 `dsh.cmd` 等 Windows 入口。桌面程序 `DSH Desktop.exe` 单独检测。
2. 读取 DSH profile（默认 `~/.dsh/profiles/web`，若设置了 `DSH_PROFILE_DIR` 则优先使用它）。
3. 如果还找不到 `dsh` 命令或 profile 目录，不会强行安装；概览页会显示「首次配置 / 环境体检」向导。App 每 20 秒自动重新检测，等 DSH 就绪后自动继续安装配置。
4. 检查四个插件：`dsh-video-coursemap`、`dsh-memory-evolve`、`dsh-course-notes`、`dsh-study-notes`：
   - 需要安装、重装或回滚时先运行 `dsh --version`。如果启动失败、返回非零退出码或超过 15 秒，本次操作会在备份和复制插件前停止。
   - 缺失时自动用 `dsh plugin --profile <profile> add ...` 安装（优先使用随包内置副本，不依赖网络）：
     - 安装版和便携版会把新安装、更新或修复的插件复制到 `<userData>/plugins/` 下的独立目录，校验通过后再用 `link:` 安装。便携版退出后，DSH 仍能访问副本。
     - 已装插件会检查版本和关键文件。同版本缺件或链接仍指向便携版临时解压目录时，会尝试修复。不会自动降级较新的正式版本。
     - 单独缺少 coursemap 或 memory-evolve 时保留 GitHub 回退。整套内置目录缺失时停止自动安装，保留当前配置。
   - 安装子进程关闭 stdin 并带超时/进程树清理，避免 pnpm 卡住；每一步安装进度都会写入日志并显示在向导里
   - coursemap 已安装时重放运行时补丁（提示词、高亮归一化、Word 转 JS）
   - 在 profile 的 `cordis.patch.yml` 顶层写入：
     - coursemap 的 `outputDir` → `<数据目录>\知识地图`
     - memory-evolve 的 `sessionEnabled: true`（开启「会话编排」）
     - course-notes 的目录与投递配置
     - study-notes 的 `studyDir` → `<数据目录>\复习资料`
5. 改写 `cordis.patch.yml` 前会先备份为 `cordis.patch.yml.bak-<时间>`，写入时保留原有注释、其他配置项和行内注释。
6. 安装/更新插件后需要**重启 DSH** 生效（host 插件模块有缓存）。设置页和向导都提供「打开 DSH 界面」「重启 DSH」按钮；如果按钮不可用（例如 DSH 由命令行 `dsh web` 启动），手动重启 DSH 即可。
7. 在设置里保存工作区或 DSH 路径后会自动重新同步 `cordis.patch.yml`，不需要重新安装插件。

### Windows 提示找不到 dsh 或检查命令失败

如果旧版停在 3/4，详情里出现 `spawn ...\pnpm\bin\dsh ENOENT`，请先使用新版重试。若仍失败，在 PowerShell 运行 `where.exe dsh.cmd`，再运行 `dsh.cmd --version` 检查能否显示版本号。

命令可用时，把 `where.exe` 输出的完整文件路径填到设置里的「dsh 命令」，保存后重试。「DSH 程序」留给桌面应用。若查不到路径，先确认已安装 DSH 命令行工具并检查 PATH。若版本检查报错，先处理终端里的具体错误。分享排障信息时请用「复制诊断」，原始详情可能包含个人路径。

自动配置是幂等的：已是最新时不会改动 `cordis.patch.yml`。

## 界面与快捷键（v0.5）

- **默认深色**：日常使用默认深色战术终端配色，浅色主题在设置页或命令面板切换；顶栏/侧栏保持深色，内容区跟随主题。
- **小窗口优先**：默认 960×600，最小 800×520；各页面在 800–1280 宽度内自适应，窗口大小和位置会保存；从托盘可随时隐藏/显示。
- **外观设置**：设置页「外观」可调深/浅主题、紧凑/舒适用距、侧栏折叠、启动自检/终端动效；顶部「自动检测并记笔记」开关与通知开关仍随引擎/桌面通知设置保存。
- **命令面板**：`Ctrl+K` 打开，支持页面跳转、切换主题/密度/动效/侧栏、刷新快照、打开 DSH 界面；输入 `>` 后进入本地终端模式（`help` 查看命令），属于纯本地彩蛋，不联网、不影响真实业务。
- **彩蛋**：连续点侧栏 Logo 10 次切换到警戒配色（红/橙强调色）；终端效果关掉后启动自检只是静态显示。

## 八个页面干什么

| 页签 | 能看到什么 | 能改什么 |
| --- | --- | --- |
| 首页 | 当前屏幕的识别/总结状态与五阶段流水线、最新笔记预览、最近两条笔记、继续复习、可展开的学习统计与诊断、学科书架；DSH 未就绪时显示「首次配置 / 环境体检」向导（检查项、安装进度/日志、打开/重启 DSH） | 点击学科进入对应笔记；启动引擎；开关生成 |
| 实时轮询 | 当前前台窗口、最近 40 条观察/处理流水、引擎在线状态（可按事件类型筛选、搜索流水） | 总开关、检测间隔 5–120s、稳定确认次数 1–5、桥接轮询间隔 2–60s（热生效，不重启） |
| 实时总结 | 本节课五阶段流水线、引擎实际生效参数、最新笔记 Markdown 预览 | 跳到笔记管理打开最新笔记 |
| 笔记管理 | 左侧按标题/内容搜索并按学科、投递状态筛选的笔记列表；右侧 Markdown 编辑与预览；投递状态（含「排队投递中」） | 改正文、改学科（可新建学科）、加入复习、移到回收站、还原、重新投递到新会话。切换笔记时可保存、放弃或继续编辑。改学科和删除前请先保存修改 |
| 批量导入 | 粘贴链接解析分P/合集/系列 → 按「全部/未导入」筛选勾选集 → 进度条与全部/失败/跳过结果筛选 | 选择集（可全选未导入/清除）、是否导入后自动投递、最多集数、开始/取消；超过上限直接拦截；失败结果可一键重试 |
| 复习资料 | 左侧资料列表（按学科、状态筛选和搜索），右侧摘要、重点清单（老师标注 / AI 判断）、公式、术语、易错点；处理进度、失败原因和解析提醒；整理完成后可生成练习题，支持全部题目/只练错题、作答解析和统计 | 选择学科后导入 PDF/PPT/DOCX/图片/TXT/MD，或拖入文件、Ctrl+V 粘贴截图；失败资料可重试；「给重点出题」生成 5–8 道单选题，可作答、看解析、重练错题或清空记录 |
| 设置 | DSH 环境、四个插件安装/配置状态、路径设置、引擎快照；DSH 检查与插件安装/同步；备份与恢复入口 | 修改数据目录、DSH 配置路径、一键安装并配置插件、打开/重启 DSH、同步配置、备份/恢复工作区；「外观」区可调深/浅主题、紧凑/舒适用距、终端效果和侧栏折叠；含「自动投递到新会话」「串行保护」「桌面通知」开关和发送测试通知；插件更新前自动备份旧版本，可按备份回滚 |
| 日志 | 独立的日志页：轮询 / 投递 / 引擎 / 应用日志，关键词搜索、行号控制台（poll / delivery / engine / app，可开启 3 秒自动刷新和跟随末尾） | 切换日志种类、搜索、复制内容 |

开关和参数是热生效的：App 写 `app-control.json`，桥接插件约 2s 读取并热改 coursemap 配置，实际生效值回写到 `engine.json`（App 顶部把「期望值」和「引擎实际生效值」分开显示）。

## 学习进度与恢复

- 切换页面会保留本次应用会话的导入表单和练习位置。练习按资料、题集分开记录，重新出题会重置位置。首页可直接继续复习。
- 「加入复习」使用已保存的正文。同一篇笔记内容未变时打开已有资料，修改后可再创建一份。答题后可在解析中回看重点或原文。
- 删除后可在「笔记管理 → 回收站」还原。恢复记录保存在本机工作区的 `.state/note-trash/`，不包含在手动备份中。同名冲突时保留现有笔记。
- 窗口较窄时，笔记和复习页在列表与详情之间切换。返回按钮会把焦点移回列表。

## 批量导入

重试会读取当前任务的完整失败记录，沿用原投递设置。切换解析链接不会改变重试对象。任务已被替换或原分集信息不完整时，请重新解析原链接。

支持粘贴：

| 输入 | 展开成 |
| --- | --- |
| `BV...` 或 `bilibili.com/video/BV...` | 单集；多分P 展开全部分P；属于合集则展开整个合集 |
| 同上 + `?p=3` | 同上，默认只勾第 3 集 |
| `space.bilibili.com/<mid>/channel/collectiondetail?sid=<id>` | 空间合集全部视频 |
| `space.bilibili.com/<mid>/channel/seriesdetail?sid=<id>` | 空间系列全部视频 |
| 收藏夹 / 稍后再看 / medialist | 暂不支持（需要登录 Cookie），会明确报错 |

每集：按该集 cid 抓弹幕/按 aid 抓热评/简介与标签 → LLM 分类 → LLM 生成笔记 → 追加学科手册/state/笔记中心。默认台账记 `baseline`、不自动开会话；可勾选导入后自动投递。执行时一次一集，期间后台检测临时挂起；每 5 集和结束时重建 Word 与课程总览；可取消。

## 复习资料

复习资料页先整理老师重点：导入 PDF、PPTX、DOCX、图片、TXT / Markdown 后，App 先在本机解析文字、图片和原文标注线索（加粗、高亮、下划线、“重点/必考/掌握”等字样），生成 `document.json` 任务；DSH 里的 `dsh-study-notes` 插件读取任务、带上图片（模型支持看图时）调用当前模型，输出摘要、重点清单、公式、术语和易错点。整理完成后点击「给重点出题」，插件会根据重点清单再生成 5–8 道单选题并写入 `quiz.json`。

- 重点条目区分“老师标注”和“AI 判断”，并尽量标出页码、幻灯片或段落来源。
- 练习题支持全部题目 / 只练错题、逐题查看“对应重点”和解析、上一题/下一题、清空记录；摘要和题面只保存在本机，不自动投递到 DSH 会话。
- 处理中会显示进度和阶段；失败会显示原因，可在页面里重试；整理或出题失败会显示原因，出题失败可再次点「重新出题」重试；整理完成或失败会发系统通知。
- 需要 DSH 正在运行且 `dsh-study-notes` 插件在线（页面顶部有 AI 插件在线状态，离线时到设置页安装/重启 DSH）。

## 备份、恢复与插件回滚

- 设置页 →「备份与恢复」可把 `知识地图/`（只含手册源文件，不含轮询日志等运行态）、`笔记中心/`、`复习资料/`（不含 `jobs/` 临时任务和 `plugin.log`/`plugin-state.json`）打包成带 `manifest.json` 的 zip；取消或退出不会留下半截备份。
- 「从备份恢复」先校验清单与路径并解压到临时目录，再把当前数据另存为 `%APPDATA%\lesson-assistant\backups\pre-restore-<时间>.zip`，随后整体替换三个数据目录；任一步失败会尽量恢复原目录。恢复不包含 App 设置、DSH 插件或安装包本身。
- 设置页的四个插件被更新/重装前，会自动把当前安装目录备份到 `%APPDATA%\lesson-assistant\plugin-backups\<key>\`（每插件保留最近 3 份）；插件条目出现「回滚 x.y.z」按钮时可回滚到旧版本，回滚后同样需要重启 DSH。

## 笔记结构约定

所有生成的笔记遵守同一结构：简介 → 核心知识点 → 本章节重点公式 → 表格与结构图 → 弹幕与评论讨论焦点 → 思维导图。

- 表格用 Markdown 管道表；Word 里是原生表格
- 重点公式用 `### 本章节重点公式` + `- **名称**：$LaTeX$`，面板和 Word 以等宽文本展示
- 重点概念用 `==🟡️概念或关键句==`，面板黄色高亮，Word 黄色高亮 + 加粗
- mermaid mindmap 在 Word 里转成原生大纲

Word 完全由纯 JS（docx 库）生成，支持标题、列表、引用、代码块、粗体/斜体、黄色高亮、等宽公式、管道表格和 mermaid mindmap 大纲。

## 排障

| 现象 | 原因 / 处理 |
| --- | --- |
| 设置里提示找不到 DSH | 在设置里填 DSH 命令行/可执行文件路径，或确认 `dsh` 在 PATH 中；检查 profile 目录（默认 `~/.dsh/profiles/web`） |
| 插件装完后不生效 | 重启 DSH（host 插件模块有缓存）；确认四个插件状态都是「已安装」且「配置已写入」 |
| 安装停在 3/4 | 展开「查看详情」核对插件名和实际资源目录。「复制诊断」会排除本机路径和原始日志。若提示内置文件不完整，请换完整的便携包或安装包。仓库中的 `pnpm build:plugin` 不会更新已打包的 EXE。内置资源正常时可重新修复，再重启 DSH。 |
| 新会话没出现 | 看 memory-evolve 的「会话编排」是否开启（App 会自动写 `sessionEnabled: true`，改完要重启 DSH）；看交付日志 |
| 桥接没有心跳（engine.json 过期） | 桥接插件未加载或 DSH 没重启；确认 `dsh-course-notes` 安装状态，必要时重装并在设置页查看 profile 路径 |
| 改了笔记 Word 没变 | 面板编辑会直接重建 Word；若 Word 被占用会失败，关掉 Word 后重试 |
| 改了插件/共享代码不生效 | 重新 `pnpm build:plugin`（或 `pnpm build`）后重装桥接插件并重启 DSH；host 插件有模块缓存 |
| 改了 coursemap 上游版本后补丁没上 | App 启动时会重放补丁；也可在设置页重新执行「一键安装并配置插件」 |
| 配错工作区后插件还指向旧目录 | 在设置里重新选择工作区并保存后会自动同步；若同步失败，设置页会给出原因，原 `cordis.patch.yml` 会保留备份 `cordis.patch.yml.bak-<时间>` |
| 批量导入点击开始后提示 `An object could not be cloned` | 这是旧版把 Vue 响应式对象直接传给 Electron IPC。请升级到包含导入参数清洗的版本后重新解析并开始导入。 |
| 批量导入一直排队 | 确认桥接插件是当前版本并已重启 DSH；确认引擎开启 |
| 批量导入某集失败 | 常见是 B 站接口限流或需要登录，稍后重试该集 |
| 看视频没记录 | coursemap 只识别前台浏览器/客户端里的 B 站视频窗口；后台/最小化不识别；标题过短/搜索页会被跳过；同一视频只记录一次 |
| 复习资料一直停在“等待 AI 整理” | 看页面顶部是否显示“AI 插件离线”；确认设置里 `dsh-study-notes` 已安装并已重启 DSH；查看 `<数据目录>\复习资料\plugin.log` |
| 出题一直停在“正在出题”或失败 | 确认复习资料已整理完成且 `dsh-study-notes` 在线；看资料详情里的失败原因，点「重新出题」重试；生成题目会消耗模型调用 |
| 备份/恢复失败 | 确认选择的是合法的 `.zip` 备份且磁盘有空间；恢复只替换三个数据目录下的文件，不会动设置；恢复前安全备份保存在 `%APPDATA%\lesson-assistant\backups\` |
| 插件没有“回滚”按钮 | 只有更新/重装过该插件且旧版本备份存在时才显示；先执行一次更新或重装，备份在 `%APPDATA%\lesson-assistant\plugin-backups\` |
| 扫描版 PDF / 图片识别不到文字 | 扫描件没有文字层，需要 OCR 或支持看图的模型；页面会给出解析提醒，可以换支持图片的模型或先转成文字 |

## 已知限制

- 只能识别前台窗口中的 B 站视频（coursemap 既定行为）。
- 多数 B 站视频没有机器字幕，字幕是尽力抓取；评论匿名接口条数有限，失败会静默降级。
- 同一视频标题在同一学科下只交付一次（台账主键 = 学科 + 标题）；刻意重学同一课需手动投递历史笔记。
- 自动交付会新开会话并跑一轮 AI 回复，产生 token 消耗；不需要时可在「实时轮询」里关掉投递开关。
- 插件已随包内置，首次安装无需联网；仅内置副本缺失回退 GitHub 或手动更新外部插件时需要网络。
- 复习资料暂不支持旧版 `.doc` / `.ppt` 格式（请先另存为 `.docx` / `.pptx`）；老的扫描版 PDF 若无文字层且识别失败，整理结果会受限；出题范围为 5–8 道单选题，不包含多选/主观题，题目和作答记录仅存本机。
- 数据备份只覆盖三个数据目录，不含 App 设置、DSH profile 与插件本身；手动备份不会自动定时，恢复前请确认当前没有正在进行的导入/整理任务。
- 插件更新/回滚依赖 `dsh plugin` 命令并需要重启 DSH；回滚只保留最近 3 份备份，旧版本不会自动清理其他 `plugin-backups` 目录。
- Electron 开发/打包在 Windows 上受文件完整性标签或安全软件影响时，可能需要换目录或放行；安装包产物在 `release/`。

## 开发交接

更详细的模块拆分、文件契约和踩坑记录见 [HANDOVER.md](HANDOVER.md)。

实现与验收记录见 [M1 · 减少误操作和返工](todo.md#m1) 和 [M2 · 提高日常学习效率](todo.md#m2)。实机验收与[发布前核对](todo.md#发布前核对)单独记录。
