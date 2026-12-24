# 课程助手 · 开发交接（Handover）

> 更新时间：2026-12-19。主分支基线已迁移为 Electron 桌面版；分支 `feature` 上完成桌面化改造、第一批体验修复、托盘/图标、第二批体验完善，以及第一版「复习资料」。本地分支 `refactor/v0.5-terminal-ui` 上完成 v0.5 界面改版与工程加固；分支 `feat/v0.6-practice` 上完成第二阶段出题闭环、备份/恢复、插件更新与回滚，以及开发/安装用户数据目录隔离。

## 1. 这一版做了什么

- 删除原 NestJS 后端与独立前端工程，改成单个 Electron 应用（electron-vite 三端：main / preload / renderer）。
- 删除本地 HTTP + SSE 控制台：渲染层通过 preload 暴露的 IPC 调用主进程服务，业务代码直接复用原后端逻辑。
- 用纯 JS（`docx` 库）实现 Markdown→Word，去掉 coursemap 对 Python/python-docx 的依赖；coursemap 的 `convertToDocx` 被补丁改成空操作，Word 统一由桥接插件/App 侧的共享模块重建。
- 桥接插件内置共享模块（`plugin/dsh-course-notes/shared/`，由 `pnpm build:plugin` 生成），并自带 `dsh.bundle.patch`；安装后无需手工 insert，配置通过 profile `cordis.patch.yml` 顶层项写入。
- 新增 DSH 环境管理：检测 `dsh` 命令、DSH Desktop、profile 目录；自动/一键安装插件、重放 coursemap 补丁、写入 coursemap 输出目录、开启 memory-evolve `sessionEnabled`、写入桥接插件与复习资料插件配置；启动时自动执行一次环境检查。
- 保留原有功能并扩展为多个页面（首页 / 实时轮询 / 实时总结 / 笔记管理 / 批量导入 / 设置 / 日志，后来新增复习资料），设置页增加 DSH 环境检测与插件安装面板。
- 第一批体验修复：新增「首次配置 / 环境体检」向导与每 20s 自动重查；配置写入改为 YAML Document 编辑（保留注释、写前备份 `.bak-<时间>`）；保存工作区/设置时自动同步配置；增加打开/重启 DSH 按钮；增加「自动投递到新会话」「串行保护」开关；日志每 3s 自动刷新。
- 主进程：前台窗口采集改为异步 spawn，不再同步卡住主进程；快照对笔记做文件指纹缓存；引擎暂停超时会取消本次写入并恢复开关。
- 笔记/导入防误操作：笔记未保存切走/改学科会确认；删除只确认一次；重新投递加入队列去重与排队状态；批量导入超限直接拦截、活跃任务不可覆盖、失败数按全任务统计，失败集可一键重试；最新笔记排序补齐同时间/同序号兜底。
- 后续修复：DSH 插件随应用打包（coursemap / memory-evolve 内置副本，优先本地 link 安装，避免 GitHub 慢下载；course-notes 与新增的 study-notes 直接 link 本地源码）；DSH 安装子进程关闭 stdin 并加超时/进程树清理，逐步上报安装进度；启动完成后的自动重查不再重复执行成功过的检查。
- 托盘与图标：新增 `build/icon.ico`（16–256 多尺寸，绿色圆角底 + 白色展开书本 + 橙色播放三角）和 `build/icon.png`；Electron 主进程创建系统托盘（打开/隐藏/退出，左键显示窗口），关闭窗口时隐藏到托盘继续运行，只有真正退出才关闭；单实例二次启动会显示已隐藏的窗口；打包通过 `extraResources` 带上托盘图标，窗口与 exe 使用同一图标。
- 第二批体验完善：界面改为左侧导航 + 顶栏的页面布局（首页 / 实时轮询 / 实时总结 / 笔记管理 / 批量导入 / 设置 / 日志，后来新增复习资料），设置页的日志拆成独立 `LogsView`；首页重做为“当前屏幕状态 + 五阶段流水线 + 最新笔记 + 小账本 + 学科书架”，增加浅色/深色主题并统一 CSS 变量；笔记管理增加搜索、学科/状态筛选和编辑/预览双栏；批量导入增加粘贴、分集筛选、进度条、结果筛选与失败集重试；新增桌面通知（新笔记生成、投递结果、批量导入完成）并支持设置页开关与测试通知；日志页支持搜索、3 秒自动刷新、跟随末尾与复制。
- 第一版「复习资料」：侧边栏「资料」组新增复习资料页（第八个页面）；主进程 `study.ts`/`study-parse.ts` 负责导入（PDF/PPTX/DOCX/图片/TXT/MD）、本地解析、任务队列、快照与重试；新增 DSH 插件 `plugin/dsh-study-notes` 调当前模型整理摘要、老师标注/AI 判断重点、公式、术语和易错点；图片识别用 Windows 内置 OCR 兜底，模型支持看图时附上原图；整理结果只在 App 内查看，失败可重试（出题功能在 v0.6 补齐）。新增依赖 `fast-xml-parser`、`fflate`（已有 `pdfjs-dist`、`docx`、`yaml`）。
- **v0.5（重构 + UI 改版）**：
  - 设置/窗口迁移：`src/shared/settings.ts` 定义 schema v2，新增外观（深/浅主题、紧凑/舒适用距、侧栏折叠、终端效果）；旧设置自动迁移并备份 `settings.json.v1.bak`；旧 `localStorage['lesson-assistant-theme']` 首次加载迁移进新设置；窗口默认 960×600、最小 800×520，记住上次大小/位置并校验屏幕可见区域。
  - 主进程拆分：`index.ts` 保留启动编排/快照广播/通知对比，窗口交给 `window.ts`，IPC 注册交给 `ipc.ts`，通知交给 `notifications.ts`，首次安装编排交给 `setup.ts`，托盘交给 `tray.ts`，资源路径交给 `resources.ts`。
  - IPC 契约：通道/类型/校验统一到 `src/shared/ipc.ts`、`api-types.ts`、`ipc-validation.ts`；preload、渲染层 API 与主进程共用类型，运行时校验设置、插件 key、控制参数、ID、导入文件和 data URL。
  - 渲染层结构：新增 `navigation.ts`（导航分组/元数据）和 `CommandPalette.vue`（Ctrl+K 命令面板 + 本地终端彩蛋）；AppShell 负责深色侧栏/顶栏、可折叠导航、隐藏标题栏拖动区、启动自检和 Logo 十连击警戒配色；八个页面改为异步组件按页懒加载，确认页面拆分为独立 chunk；所有页面统一到终端面板样式并补 800–1280 宽度响应式规则。
  - 测试：新增 `tests/settings.test.ts` 与 `tests/ipc-validation.test.ts`；`pnpm type-check` 同时跑 `vue-tsc` 与 node 侧 `tsc --noEmit`；四个测试文件共 25 个用例通过。
  - 体积顺手清理：`plugin/dsh-course-notes/shared/`、`plugin/dsh-study-notes/shared/`、`plugin/dsh-study-notes/build/` 为 `pnpm build:plugin` 生成物，改由 `.gitignore` 忽略、不再入库。
- **v0.6（学习闭环 + 兜底）**：
  - 出题闭环：复习资料整理完成后可发起 `quiz` 任务，由 `dsh-study-notes` 根据重点清单生成 5–8 道单选题（写入 `quiz.json`）；`StudyView.vue` 支持全部题目/只练错题、作答解析、上一题/下一题和清空记录；`studyService.generateQuiz/answerQuiz/resetQuiz` 负责排队、校验与写 `quiz-state.json`；`StudyQuiz`/`StudyQuizState` 和 `normalizeStudyQuiz` 统一规范化及兼容旧数据。作答/出题完成、失败会发系统通知。
  - 备份/恢复：新增 `src/main/backup.ts`，把知识地图（仅 `.state/manuals` 及产出，不含运行态日志/状态）、笔记中心、复习资料（不含 `jobs/` 与插件运行文件）打为带 `manifest.json` 的 zip；恢复前校验清单与路径、解压到暂存目录、生成 `pre-restore` 安全备份后整目录替换，支持失败回退。IPC 新增 `backup:create`/`backup:restore`，设置页有「备份到文件 / 从备份恢复」。
  - 插件更新/回滚：`DshManager` 对四个内置插件比较源码版本（`coursemap`/`memory-evolve` 也已覆盖），更新或重装前把已安装包复制到 `plugin-backups/<key>/<时间>-<随机>/package`（保留最近 3 份）；设置页显示 `availableVersion`/`updateAvailable`/`rollbackVersion`，可单个更新或回滚，回滚前也会先备份当前版本；`dsh plugin` 的 `.cmd` 调用改用 `windowsVerbatimArguments` 避免参数被二次拆包。
  - 开发数据隔离：`main/index.ts` 在非打包且未显式传 `--user-data-dir`/`LESSON_ASSISTANT_USER_DATA` 时，把 `userData` 指向 `%APPDATA%\lesson-assistant-dev`，并给 `setAppUserModelId` 加 `--dev` 后缀，避免 `pnpm dev` 和已安装版抢单实例锁。
  - 测试：新增 `tests/backup.test.ts`、`tests/study-quiz.test.ts`；该阶段 6 个测试文件共 31 个用例通过。

## 2. 目录与模块

```text
src/
├─ main/
│  ├─ index.ts        应用启动编排；3s 快照轮询广播；通知对比与导航事件；打开/重启 DSH/配置同步
│  ├─ window.ts       BrowserWindow 创建、隐藏标题栏、安全加固、窗口大小/位置记忆、关闭到托盘
│  ├─ ipc.ts          IPC handler 注册（调用 shared 校验器与各模块）
│  ├─ notifications.ts 系统通知（新笔记/投递/导入/复习资料）与点击导航
│  ├─ setup.ts        runSetup/自动重查/插件安装流程状态
│  ├─ tray.ts         系统托盘
│  ├─ resources.ts    安装包内资源路径（dsh-plugins / 脚本 / PDF worker / 图标）
│  ├─ service.ts      原后端业务：控制文件、心跳、前台窗口、日志解析、快照、笔记、导入、withEnginePaused
│  ├─ backup.ts       工作区 zip 备份/恢复（manifest、路径校验、恢复前安全备份、目录切换回退）
│  ├─ dsh.ts          DshManager：resolveDshCli / profileDir / status / ensureProfileConfig / installMissing / installOne / rollbackPlugin / backupInstalledPlugin
│  ├─ study.ts        StudyService：导入、队列、任务文件、快照、详情、重试、出题任务、作答记录
│  ├─ study-parse.ts  DOCX/PPTX/PDF/图片/文本解析、OCR 与原文重点线索提取
│  ├─ patches.ts      coursemap 运行时补丁（提示词、高亮归一化、提示词高亮示例、convertToDocx 置空）
│  ├─ paths.ts        load/saveSettings（schema v2 迁移/备份/原子写/窗口 bounds 校验）、buildPaths、DEFAULTS_CONTROL
│  └─ resources/      poll-fg.ps1 前台窗口探测（纯 ASCII）与 ocr.ps1 图片文字识别
├─ preload/index.ts   contextBridge 暴露 window.lessonApi（IPC invoke）
├─ renderer/          Vue3 + naive-ui 按需引入 + Pinia
│  ├─ src/App.vue     主题/消息/对话框 Provider + AppShell
│  ├─ src/theme.ts    亮/暗色 naive-ui 主题 token、字体与色板；styles.css 为全局 CSS 变量/终端面板样式/响应式
│  ├─ src/navigation.ts              八个页面的导航组、代码与描述
│  ├─ src/components/ AppShell / CommandPalette / AppIcon / SetupGuide
│  ├─ src/composables/useTheme.ts   appearance（主题/密度/侧栏/终端效果）DOM 同步与旧 localStorage 迁移
│  ├─ src/stores/app.ts             快照、外观设置、笔记/导入/资料动作
│  ├─ src/utils/       format.ts、status.ts（时间/状态文案与颜色）
│  └─ src/views/       Overview / Poll / Summary / Notes / Import / StudyView / SettingsView / LogsView（按页懒加载）
└─ shared/
   ├─ notes-core.mjs  分块、手册读写、台账、笔记文件、regenerateDocx/Index、save/recategorize/delete/append
   ├─ md2docx.mjs     Markdown→Word（docx 9.x，纯 ESM 异步）
   ├─ bili.mjs        B 站链接解析、合集/分P、单集抓取
   ├─ highlight.mjs   ==🟡️高亮== 归一化
   ├─ settings.ts     设置 v2 类型/默认值/归一化/迁移
   ├─ ipc.ts          通道常量与 IPC 载荷/结果类型
   ├─ api-types.ts    渲染层与 preload 共享的 LessonApi 类型
   ├─ ipc-validation.ts IPC 入参校验器
   ├─ study-core.mjs / study-types.ts  复习资料结果标准化/类型

plugin/dsh-course-notes/  桥接插件（lib/index.js，shared/ 为构建生成物，已 gitignore）
plugin/dsh-video-coursemap/  coursemap 内置副本（lib/index.js 等 5 个文件）
plugin/dsh-memory-evolve/    memory-evolve 内置运行文件（lib / skills / scripts / vendor 等）
plugin/dsh-study-notes/      复习资料插件（lib/index.js；shared/、build/pdf.worker.mjs 为构建生成物，已 gitignore）
build/icon.ico, icon.png   应用图标（多尺寸 ICO + 512px PNG）
scripts/build-plugin.mjs  用 esbuild 把 src/shared 打成自包含 ESM 放进插件 shared/
tests/                     vitest：settings / ipc-validation / backup / dsh / service / study-quiz（31 个用例）
```

## 3. 文件契约（未变）

数据目录默认 `文档\课程助手`，可在设置中修改。

- `知识地图/.state/manuals/<学科>.md`：coursemap 写入的笔记源；每节以 `## 视频标题` 开头，note 之间用 `---` 分隔。
- `知识地图/.state/state.json`：学科/已见视频/去重；`index.md` 为课程总览源。
- `笔记中心/<学科>/<YYYYMMDD-HHmm>-<标题>.md`：单篇笔记（带 YAML 头）。
- `.state/app-control.json`（App 写、桥接读）：`version/updatedAt/enabled/pollIntervalMs/stablePolls/bridgePollMs/deliverEnabled/serialization/requests`。
- `.state/engine.json`（桥接写、App 读）：心跳 `<20s` 有效，包含 `coursemap` 实际配置、`applied`、`bridge`、`done`、`cordisYmlGuard`。
- `.state/delivered.json`：台账，主键 = 学科 + 归一化标题。
- `.state/import-job.json` / `import-status.json`：批量导入任务与进度（桥接执行）。
- `.state/poll.log`、`delivery.log`；App 自身日志在 `%APPDATA%\lesson-assistant\logs\app.log`。
- `复习资料/items/<id>/meta.json`：`{id,title,subject,fileName,kind,status,progress,stage,error,warnings,createdAt,updatedAt,counts?,resultUpdatedAt?,model?}`；`status` 为 `processing|done|error`。
- `复习资料/items/<id>/document.json`：`{version,id,title,subject,fileName,kind,text,blocks[{ref,text,emphasis?}],images[{ref,label,path,mediaType?,ocrText?}],warnings}`，由 App 解析写入。
- `复习资料/items/<id>/result.json`：`{summary,keyPoints[{text,origin:'teacher'|'ai',source,note}],formulas[{name,expression,source,note}],terms[{term,definition,source,note}],pitfalls[{text,source,note}],generatedAt,model}`。
- `复习资料/jobs/<id>.json`：App 写的待整理任务；`复习资料/plugin-state.json`：插件心跳（App 20s 内视为在线）；`plugin.log`：插件日志。

### 设置文件（schema v2）

- `%APPDATA%\lesson-assistant\settings.json`：`{schemaVersion:2, workspaceDir, dshExe, dshCli, dshGui, dshProfile, notificationsEnabled, appearance:{theme,density,sidebarCollapsed,terminalEffects}, window:{x?,y?,width,height,maximized}|null}`。
- 迁移：无 `schemaVersion` 的旧文件按 v1 读取并补齐默认值；写新文件前把原文件复制为 `settings.json.v1.bak`；`window` 仅在宽高不小于 800×520 且与可见屏幕有足够重叠时恢复（并钳制到当前屏幕工作区），否则回到居中显示，尺寸回落到合法默认值。
- 写入走临时文件 + rename 原子替换；读取失败或字段非法时回退到默认值，不破坏原文件。运行时窗口 bounds 由 `window.ts` 防抖保存。

## 4. 交叉模块接口

### shared/notes-core.mjs（主要导出）

`ensureDir/atomicWrite/errText/pad2/stamp/nowText/truncate/safeSegment/normTitle/noteKey/hashNote/splitManual/buildOverview/buildManual/manualsPath/readManual/writeManual/listNotes/findNote/readJsonSafe/readCourseState/writeCourseState/readLedger/writeLedger/moveLedgerKey/removeLedgerKey/noteFileBody/parseNoteFile/findNoteFile/writeNoteFile/moveNoteFile/deleteNoteFile/buildIndexMarkdown/regenerateDocx/regenerateIndex/saveNoteBody/recategorizeNote/deleteNote/appendNote/regenerateAll`

- 所有 Word 生成函数为 `async`（`convertMarkdownToDocx` 异步）；调用方必须 `await`。
- `regenerateAll({ manualsDir, outputDir, statePath, subjects })` 返回 `{ results:[{subject,ok,file,error?}], index:{ok,file,error?} }`。

### IPC 契约与校验（shared/api-types.ts、shared/ipc.ts、shared/ipc-validation.ts）

- 通道常量集中在 `IpcChannels`；载荷/结果类型在 `api-types.ts` 定义并导出 `LessonIpcApi`，preload 的 `window.lessonApi`、渲染层 `api.ts` 和主进程 `ipc.ts` 共用。
- 渲染层不再能传任意载荷：`parseSettingsPatch`、`parsePluginKey`、`parseControlPatch`、`parseId`、`parseStudyImportFiles`、`parseStudyImportImage` 在主进程 handler 入口执行，非法输入抛出 `IpcValidationError` 并回传错误消息。
- 新增 IPC 或字段时：先改 `shared/ipc.ts`/`api-types.ts`，再改 `ipc-validation.ts`，然后更新主进程 `ipc.ts`、preload 方法；渲染层类型错误会在 `pnpm type-check` 暴露。
- 批量导入从 Pinia 状态进入 IPC 前必须调用 `shared/import-payload.ts` 的 `toImportStartPayload()`。它只保留字符串、数字和布尔值，不能把 Vue Proxy 或带函数的响应式对象传给 `ipcRenderer.invoke()`，否则 Electron 会报 `An object could not be cloned`。

### 桥接插件（plugin/dsh-course-notes/lib/index.js）

- 关键配置：`manualsDir/notesDir/stateDir/deliverCwd/outputDir/pollMs/settleMs/deliverEnabled/deliverExisting/maxDeliverPerPoll/retryLimit/notifyWeb/sessionTitlePrefix/aliasFromSubject/notesCoreUrl/biliCoreUrl/highlightCoreUrl/importMaxTokens/importRegenerateEvery/importReasoningEffort`。
- 启动：读控制文件 → 首次 baseline → `syncCoursemap()` → `guardCordisYml()` → 心跳；2s 控制同步 + 导入执行，5s 心跳，`bridgePollMs` 交付循环。
- `loopTick`：`runOnce({mode:'pending'})` → `handleRequests()` → `syncManualDocx()`（新增：手册指纹变化时无论投递开关都会重建 Word）。
- 共享模块经 `loadSharedModule(kind)` 动态 import `notesCoreUrl/biliCoreUrl/highlightCoreUrl`（默认指向本包 `shared/`）。
- Word：coursemap 的 `convertToDocx` 被补丁改成 `return false`；桥接插件在导入收尾、交付成功、以及 `syncManualDocx` 检测到手册变化时调用 `regenerateAll`。

### DSH 环境管理（src/main/dsh.ts）

- Windows 上 `resolveDshCli()` 按设置、`DSH_CLI`、`PNPM_HOME` 及其 bin、LocalAppData 下的 pnpm/bin 与 pnpm、Roaming 下的 npm、`where.exe dsh` 顺序查找。明确指定的 Windows 入口保留原后缀。无后缀时依次尝试同名 `.cmd`、`.exe`、`.ps1`、`.bat`，仅接受非空普通文件的绝对路径。
- 手动操作先清空检测缓存。批量安装在首个需变更的插件前检查一次，单装和回滚在备份前各检查一次。检查用相同的 `runDsh()` 执行 `--version`，超时 15 秒。状态查询只查找入口。复制诊断只显示查找结果和允许的后缀，详细日志保留路径及进程输出。

- `src/main/plugin-files.mjs` 定义必需文件，electron-builder 的 beforePack / afterPack 分别校验构建源和复制后的资源。打包模式下 `prepareInstallSpec()` 先将插件复制到 `<userData>/plugins/` 下的独立目录，校验后再关联。只有 coursemap 和 memory-evolve 单独缺件时支持外部回退。开发模式下除 coursemap 外直接链接源码。
- `status()` 返回 `{ cli, profile, profileDir, profileExists, patchFile, dshExe, dshExeExists, dshGui, plugins[{key,id,name,installed,version,bundleListed,inserted,configured}], pythonRequired }`。
- `ensureProfileConfig()`：读 `cordis.patch.yml`（YAML 列表）→ 写入/合入四个插件配置项（coursemap `outputDir`；memory-evolve `sessionEnabled:true`；course-notes 全部路径与开关；study-notes `studyDir`）→ 内容相同则不写文件并返回「已是最新」。
- 配置安全：使用 `yaml` 的 `parseDocument` 保留注释与现有项；有变化时先复制为 `cordis.patch.yml.bak-<ISO 时间>`；顶层不是列表时拒绝改写；返回 `ConfigSyncResult { ok, message, changed?, backup?, skipped? }`。
- `refreshDetection()` 清空 cli/exe 缓存；启动后每 20s 重查，DSH 从缺失变为就绪时只在 setup 处于 idle/failed 时补跑一次 `runSetup(true)`，启动时已成功的检查不会被重复触发。设置保存与工作区选择后调用 `syncProfileConfig()`。
- `installMissing(progress?)`：检查四个内置插件版本，缺失或源码版本更新时安装；更新前自动把已安装插件备份到 `plugin-backups/<key>/`，coursemap 安装后始终重放补丁，最后写配置；返回 `{ok,message,logs}`。安装子进程用 `spawn` + `stdio:['ignore','pipe','pipe']`、带超时与 `taskkill /T` 清理，进度通过回调实时写入 `setupState` / app.log。
- `installOne(key)`：单个插件安装/更新/配置入口，安装前同样备份旧版本。
- `rollbackPlugin(key)`：从最近且版本不同的备份恢复；回滚前先备份当前版本；coursemap 回滚时把备份包复制到 `userData/plugins/dsh-video-coursemap` 再 link，避免直接改安装包资源；回滚后重放补丁、写配置，并提示重启 DSH。
- `status().plugins[]` 提供 `version`（当前安装）、`availableVersion`（内置源码）、`updateAvailable`、`rollbackVersion`、`bundleListed`、`inserted`、`configured`，设置页据此显示更新/回滚按钮。
- 开发模式用户数据目录：`main/index.ts` 在 `!app.isPackaged` 且没有 `--user-data-dir` / `LESSON_ASSISTANT_USER_DATA` 时指向 `%APPDATA%\lesson-assistant-dev`；`app.setAppUserModelId` 加 `--dev` 后缀。
- `applyCoursemapPatches(profileDir)` 在 `src/main/patches.ts`：4 个补丁，按锚点幂等应用；任一补丁失败会让安装返回失败（可重试）。

### 复习资料链路（src/main/study.ts、study-parse.ts、plugin/dsh-study-notes）

- 导入：`StudyService.importPaths` 把原文件复制到 `复习资料/items/<id>/source.<ext>`，写 `meta.json` 并入队；粘贴/拖入图片走 `importImageData`/`importImageBuffer`；限制单文件 100MB。
- 解析：`parseStudySource` 按扩展名分派；DOCX/PPTX 用 `fflate` 解压 + `fast-xml-parser` 读 XML；PDF 用 `pdfjs-dist` 文本层 + 注释/字体线索；图片用 Electron `nativeImage` 规范化为 PNG/JPEG，再调用 `src/main/resources/ocr.ps1`（Windows 内置 OCR）兜底；文本支持 TXT/MD；`document.json` 写完才写 job 文件。
- 插件：`plugin/dsh-study-notes` 以 `inject = ['llm']` 运行，每 3s 调 `tick`，一次处理一个任务；job 的 `type` 为 `analyze`（整理资料）或 `quiz`（根据重点出题）。模型取当前 `agentDefaultModel`（回退 `ctx.llm.listProviders()`）；通过 `ctx.get('attachments').saveImage()` 给支持 `inputModalities` 含 `image` 的模型附原图；整理结果经 `src/shared/study-core.mjs` 的 `normalizeStudyResult` 标准化写 `result.json`，出题结果经 `normalizeStudyQuiz` 标准化写 `quiz.json` 并把 `quizStatus/quizCount/quizWrongCount/quizAnsweredCount/quizUpdatedAt/quizModel` 写回 `meta.json`；出错写 `meta.error` 或 `meta.quizError` 并删除 job。源共享模块由 `pnpm build:plugin` 复制到 `plugin/dsh-study-notes/shared/study-core.mjs`。
- 状态轮询：App 3s 快照会读取 `plugin-state.json` 判断 `pluginOnline`；`main/index.ts`（现由 `notifications.ts` 承担对比）在资料 `processing` 结束或出题 `quizStatus` 变为 done/error 时发系统通知，点击跳转并选中对应资料；`studyService.recover()` 在启动/切换工作区时给停留在 `processing` 的资料补写 `analyze` job、给出题补写 `quiz` job 或重新解析。
- 出题/作答：`StudyService.generateQuiz(id)` 写 `quiz` job 并重置 quiz 相关 meta；`answerQuiz(id, questionId, choice)` 校验资料 id（6–64 位）和题目 id（1–64 位字母数字/下划线/短横线），写 `quiz-state.json` 并返回解析；`resetQuiz` 清空记录。`test` 里覆盖了 `q1` 这类短题目 id 的回归。
- 渲染：`StudyView.vue` 左列表右详情；支持学科筛选/状态筛选/搜索、文件选择、拖拽、Ctrl+V 截图；整理完成后显示「练习题」区域，含「给重点出题/重新出题」、全部题目/只练错题、上一题/下一题、选项按钮、回答正确/错误与正确答案解析、清空记录；API 走 preload 的 `study:*` 和 `renderer/api.ts`。

## 5. 开发/测试命令

```powershell
pnpm install
pnpm test          # vitest
pnpm type-check    # vue-tsc（渲染层）+ tsc --noEmit（主进程/preload/shared/scripts）
pnpm build         # pnpm build:plugin + electron-vite build
pnpm dev           # build:plugin + electron-vite dev
pnpm pack          # electron-builder --dir
pnpm dist          # electron-builder（NSIS + portable）
```

- 插件共享模块：改 `src/shared/*.mjs` 后必须 `pnpm build:plugin`，再重装插件并重启 DSH（DSH host 插件模块按版本缓存）。
- M2 通过 10 个文件共 55 项 Vitest 测试。生产构建后运行 `pnpm exec electron tests/window-smoke.cjs`，使用临时用户目录、模拟 IPC 数据和隐藏窗口检查两种窗口尺寸与两档缩放。
- 开发提示：本工作区在 Windows 上曾受完整性标签/杀软影响导致 Electron 从 `node_modules` 启动失败；如果遇到类似 `0x80000003`/沙箱错误，可把 Electron 可执行文件临时复制到普通目录运行，或调整文件权限/白名单。

## 6. 用户约定与踩坑

- **git**：在功能分支本地 commit，**禁止 push**（除非用户明确要求）；`.gitignore` 覆盖依赖、构建产物（`out/`、`release/`）、运行数据（`.state/`、`知识地图/`、`笔记中心/`、`*.log`、`.tmp*`）以及插件构建生成物（`plugin/dsh-course-notes/shared/`、`plugin/dsh-study-notes/shared/`、`plugin/dsh-study-notes/build/`）。
- **依赖**：包管理器 pnpm；需要新增依赖前先征得用户同意。
- **DSH 插件**：官方安装入口是 `dsh plugin --profile <profile> add <spec>`；不要手工在 profile 里重复 insert 带 bundle patch 的插件（会重复 id）。
- **插件模块缓存**：DSH 按 package.json version 缓存 host 插件；改插件代码必须升版本/重装并重启 DSH。
- **`String.replace` 陷阱**：新文本包含 `$LaTeX` 等 `$` 序列时用函数替换 `replace(a, () => b)`，避免 `$'`/`$$` 被当成替换模式。
- **PowerShell 5.1 脚本不能含中文**（无 BOM 会按 ANSI 解码）——`poll-fg.ps1` 只用 ASCII。
- **复习资料解析注意**：Windows PowerShell 5.1 的 OCR 脚本 `src/main/resources/ocr.ps1` 只做本地尽力识别，失败返回空串由插件用看图模型兜底；`pdf.worker.mjs` 必须随插件目录存在，否则 PDF 解析会失败；`.doc`/`.ppt` 旧格式直接报错提示另存为新格式。
- **不要批量杀 node.exe**（会误杀 DSH 运行时 worker）。
- **同一时间只跑一个 DSH 宿主**（多实例会互踩台账/心跳）。
- **DSH 安装子进程必须关闭 stdin**：pnpm / `dsh plugin add` 在无 TTY 环境下继承 stdin 会挂住不返回；`runProcess` 使用 `stdio: ['ignore','pipe','pipe']`，并为超时补上进程树清理。
- **coursemap 提示词补丁**依赖其源码里的锚点；升级 coursemap 后如果补丁锚点失效，安装会报错，需更新 `src/main/patches.ts`。
- **Word 生成**：由 `src/shared/md2docx.mjs` 实现（标题/列表/引用/代码块/粗斜体/高亮/等宽公式/管道表格/mermaid mindmap）；coursemap 侧的 Python 路径已禁用。
- **首次启动自动安装**：`main/index.ts` 的 `runSetup(true)` 在 DSH CLI 和 profile 存在时后台执行；结果写入 `setupState` 并在概览向导/设置页显示，安装过程逐步显示进度，失败日志可展开；每 20s 自动重查，DSH 稍后就绪时只在 setup 未成功（idle/failed）时自动继续。设置页可手动重试。
- **引擎暂停保护**：`withEnginePaused` 在串行保护开启时会把 `app-control.json.enabled` 置 false；若 12s 内插件未确认暂停，取消本次修改并恢复 enabled，避免超时后继续硬写。
- **桌面通知**：主进程在 `snapshot` 之后对比上次状态，只对新笔记（baseline 不通知）、通知状态变化为 delivered/failed/gaveup 的笔记、批量导入从 running/pending 变为 done/error、复习资料从 processing 变为 done/error、以及出题 `quizStatus` 变为 done/error 的情况发送系统通知；首次快照只做种子化不通知。点击通知发 `app:navigate`，由 AppShell 跳到对应页面/笔记/资料。开关为 `settings.notificationsEnabled`（默认 true），并可通过 `notifications:test` 测试。
- **主题与外观**：设置里的 `appearance`（theme/density/sidebarCollapsed/terminalEffects）是唯一数据源；`useTheme` 负责把外观同步到 `documentElement` 的 `data-theme`/`data-density`/`data-effects` 并持久化，首次加载会把旧 `localStorage['lesson-assistant-theme']` 迁入新设置后删除；`theme.ts` 的 `buildThemeOverrides(dark)` 给 naive-ui 组件提供亮/暗 token，`styles.css` 的 CSS 变量（亮/暗）是自定义组件配色依据，新增 UI 必须走变量，避免写死颜色。深/浅主题切换热键为 `T`，命令面板 `Ctrl+K`，侧栏折叠 `Ctrl+B`。
- **界面彩蛋**：侧栏 Logo 连续点击 10 次切换警戒配色（红/橙强调色）；命令面板输入 `>` 进入本地终端模式，支持 `help`、`theme`、`density`、`effects`、`sidebar`、`page` 等本地命令，纯本地不联网；终端效果开关关闭后只做静态显示。新增彩蛋不要影响真实业务路径。

## 7. 开发计划与已知限制

提交顺序、依赖和验收结果统一维护在 [todo.md](todo.md)。M1、M2 已本地提交，真实环境验收仍待完成。

- [M1 · P1](todo.md#m1) 先处理草稿保护、原任务重试和误删恢复，再区分引擎状态与当前课程进度。涉及任务或笔记文件的变更需覆盖旧数据和失败恢复。
- [M2 · P2](todo.md#m2) 从切页恢复、笔记与复习互通开始，再调整首页与小窗口布局。导航合并和跨资料错题本先评估。
- 每次提交附相关测试和文档，签名后验签。发布前单独核对 P0 实机结果及[发布检查](todo.md#发布前核对)。

### M3 · DSH Desktop 适配（P0，代码已完成）

实施顺序和三种环境的验收标准见 [M3 清单](todo.md#m3)。本机用模拟 Desktop 目录验证了入口和 profile 隔离，尚未验证真实 Desktop 安装实例。

- `@deepseek-ai/dsh` 的 `README.zh.md` 和 `parseDshArgs()` 表明，npm CLI 会拒绝对保留的 `desktop` profile 执行插件管理。Desktop 随附的 `resources/runtime/cli/bin/dsh.cmd` 可管理已初始化的专属 profile。
- [环境检测](src/main/dsh.ts)区分自动、Desktop 和 Web。Desktop 模式使用 `$DSH_HOME/profiles/desktop`，要求先启动一次 Desktop，再完全退出后安装插件。自动模式同时发现两套环境时停在选择状态。
- [笔记桥接插件](plugin/dsh-course-notes/lib/index.js)从 `profileDir` 配置读取 cordis 文件路径，不再固定使用 `profiles/web/cordis.yml`。配置同步、插件安装和回滚使用同一目标 profile。

### 当前实现与限制

- 插件应用内更新/回滚已覆盖四个内置插件（比较内置源码版本，更新/重装前备份，保留最近 3 份）。
- v0.5 已完成：主进程拆分、shared IPC 类型/校验、设置 schema v2 迁移、界面大改、命令面板/彩蛋、窗口 bounds 记忆、懒加载拆分与体积生成物入库清理；已 push 并创建 PR #5。
- 导入快照展示最近 20 条，`LessonService.retryImport()` 按任务 ID 读取完整失败记录，复用原分集和投递选项，拒绝来源不明的重试。
- 笔记回收站位于课程状态文件旁的 `note-trash/`。恢复保留原投递记录，重新生成 Word 和索引。同名冲突不会覆盖已有文件。
- Pinia 在当前会话保存导入表单和按资料分组的练习位置。复习资料的 `sourceNote` 保存来源 ID 和内容哈希，原文回看通过 `study:reference` 按需读取。
- 安装包（NSIS/portable）尚未在干净机器上做完整回归；开发机 Electron 启动曾受完整性标签限制。
- 插件升级与回滚、数据备份与恢复已完成；安装包完善（NSIS/portable 干净机回归、卸载残留）仍待做。
- 复习资料后续可做：题库/错题本持久化、多选题/主观题、往年卷拆题（当前明确不做）；支持旧版 `.doc`/`.ppt` 需额外的转换方案或引导另存；OCR 只覆盖 Windows 自带语言包。
- `docs/学科词典.md` 保留为参考；旧 NestJS API 文档、Python 脚本、旧脚本已删除。
