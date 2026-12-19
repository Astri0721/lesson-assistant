# 课程助手 · 开发交接（Handover）

> 更新时间：2026-12-18。主分支基线已迁移为 Electron 桌面版；分支 `feature` 上完成桌面化改造、第一批体验修复、托盘/图标、第二批体验完善，以及第一版「复习资料」。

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
- 第一版「复习资料」：侧边栏「资料」组新增复习资料页（第八个页面）；主进程 `study.ts`/`study-parse.ts` 负责导入（PDF/PPTX/DOCX/图片/TXT/MD）、本地解析、任务队列、快照与重试；新增 DSH 插件 `plugin/dsh-study-notes` 调当前模型整理摘要、老师标注/AI 判断重点、公式、术语和易错点；图片识别用 Windows 内置 OCR 兜底，模型支持看图时附上原图；整理结果只在 App 内查看，失败可重试，出题按钮显示“锐意开发中”。新增依赖 `fast-xml-parser`、`fflate`（已有 `pdfjs-dist`、`docx`、`yaml`）。

## 2. 目录与模块

```text
src/
├─ main/
│  ├─ index.ts        BrowserWindow 创建；系统托盘/关闭到托盘；IPC handler；3s 快照轮询广播；runSetup/自动重查/打开与重启 DSH/配置同步
│  ├─ service.ts      原后端业务：控制文件、心跳、前台窗口、日志解析、快照、笔记、导入、withEnginePaused
│  ├─ dsh.ts          DshManager：resolveDshCli / profileDir / status / ensureProfileConfig / installMissing / installOne
│  ├─ study.ts        StudyService：导入、队列、任务文件、快照、详情、重试
│  ├─ study-parse.ts  DOCX/PPTX/PDF/图片/文本解析、OCR 与原文重点线索提取
│  ├─ patches.ts      coursemap 运行时补丁（提示词、高亮归一化、提示词高亮示例、convertToDocx 置空）
│  ├─ paths.ts        load/saveSettings、buildPaths、DEFAULTS_CONTROL
│  └─ resources/      poll-fg.ps1 前台窗口探测（纯 ASCII）与 ocr.ps1 图片文字识别
├─ preload/index.ts   contextBridge 暴露 window.lessonApi（IPC invoke）
├─ renderer/          Vue3 + naive-ui 按需引入 + Pinia
│  ├─ src/App.vue     主题/消息/对话框 Provider + AppShell
│  ├─ src/theme.ts    亮/暗色 naive-ui 主题 token；styles.css 为全局 CSS 变量与组件样式
│  ├─ src/components/ AppShell / AppIcon / SetupGuide / …
│  ├─ src/composables/useTheme.ts  主题切换（localStorage + prefers-color-scheme）
│  ├─ src/stores/app.ts             快照、主题无关的界面状态与笔记/导入动作
│  ├─ src/utils/       format.ts、status.ts（时间/状态文案与颜色）
│  └─ src/views/       Overview / Poll / Summary / Notes / Import / StudyView / SettingsView / LogsView
└─ shared/
   ├─ notes-core.mjs  分块、手册读写、台账、笔记文件、regenerateDocx/Index、save/recategorize/delete/append
   ├─ md2docx.mjs     Markdown→Word（docx 9.x，纯 ESM 异步）
   ├─ bili.mjs        B 站链接解析、合集/分P、单集抓取
   └─ highlight.mjs   ==🟡️高亮== 归一化

plugin/dsh-course-notes/  桥接插件（lib/index.js，shared/ 为打包产物）
plugin/dsh-video-coursemap/  coursemap 内置副本（lib/index.js 等 5 个文件）
plugin/dsh-memory-evolve/    memory-evolve 内置运行文件（lib / skills / scripts / vendor 等）
plugin/dsh-study-notes/      复习资料插件（lib/index.js、shared/、build/pdf.worker.mjs；npm 源在 src/shared/study-core.mjs）
build/icon.ico, icon.png   应用图标（多尺寸 ICO + 512px PNG）
scripts/build-plugin.mjs  用 esbuild 把 src/shared 打成自包含 ESM 放进插件 shared/
tests/                     vitest：paths / dsh / service 等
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

## 4. 交叉模块接口

### shared/notes-core.mjs（主要导出）

`ensureDir/atomicWrite/errText/pad2/stamp/nowText/truncate/safeSegment/normTitle/noteKey/hashNote/splitManual/buildOverview/buildManual/manualsPath/readManual/writeManual/listNotes/findNote/readJsonSafe/readCourseState/writeCourseState/readLedger/writeLedger/moveLedgerKey/removeLedgerKey/noteFileBody/parseNoteFile/findNoteFile/writeNoteFile/moveNoteFile/deleteNoteFile/buildIndexMarkdown/regenerateDocx/regenerateIndex/saveNoteBody/recategorizeNote/deleteNote/appendNote/regenerateAll`

- 所有 Word 生成函数为 `async`（`convertMarkdownToDocx` 异步）；调用方必须 `await`。
- `regenerateAll({ manualsDir, outputDir, statePath, subjects })` 返回 `{ results:[{subject,ok,file,error?}], index:{ok,file,error?} }`。

### 桥接插件（plugin/dsh-course-notes/lib/index.js）

- 关键配置：`manualsDir/notesDir/stateDir/deliverCwd/outputDir/pollMs/settleMs/deliverEnabled/deliverExisting/maxDeliverPerPoll/retryLimit/notifyWeb/sessionTitlePrefix/aliasFromSubject/notesCoreUrl/biliCoreUrl/highlightCoreUrl/importMaxTokens/importRegenerateEvery/importReasoningEffort`。
- 启动：读控制文件 → 首次 baseline → `syncCoursemap()` → `guardCordisYml()` → 心跳；2s 控制同步 + 导入执行，5s 心跳，`bridgePollMs` 交付循环。
- `loopTick`：`runOnce({mode:'pending'})` → `handleRequests()` → `syncManualDocx()`（新增：手册指纹变化时无论投递开关都会重建 Word）。
- 共享模块经 `loadSharedModule(kind)` 动态 import `notesCoreUrl/biliCoreUrl/highlightCoreUrl`（默认指向本包 `shared/`）。
- Word：coursemap 的 `convertToDocx` 被补丁改成 `return false`；桥接插件在导入收尾、交付成功、以及 `syncManualDocx` 检测到手册变化时调用 `regenerateAll`。

### DSH 环境管理（src/main/dsh.ts）

- `PACKAGES`：coursemap → GitHub Release tgz；memory-evolve → `github:csyangwen/dsh-memory-evolve`；course-notes → 本地 `link:<pluginSourceDir>`；study-notes → 本地 `link:<studyPluginSourceDir>`。内置优先：`bundledInstallSpec()` 对 coursemap 先把内置副本复制到 `<userData>/plugins/dsh-video-coursemap` 再 `link:`，memory-evolve 直接 `link:<resources>/dsh-plugins/dsh-memory-evolve`；内置副本缺失时才回退上面的外部地址。course-notes 与 study-notes 都会按 `package.json` 版本判断是否需要重装更新。
- `status()` 返回 `{ cli, profile, profileDir, profileExists, patchFile, dshExe, dshExeExists, dshGui, plugins[{key,id,name,installed,version,bundleListed,inserted,configured}], pythonRequired }`。
- `ensureProfileConfig()`：读 `cordis.patch.yml`（YAML 列表）→ 写入/合入四个插件配置项（coursemap `outputDir`；memory-evolve `sessionEnabled:true`；course-notes 全部路径与开关；study-notes `studyDir`）→ 内容相同则不写文件并返回「已是最新」。
- 配置安全：使用 `yaml` 的 `parseDocument` 保留注释与现有项；有变化时先复制为 `cordis.patch.yml.bak-<ISO 时间>`；顶层不是列表时拒绝改写；返回 `ConfigSyncResult { ok, message, changed?, backup?, skipped? }`。
- `refreshDetection()` 清空 cli/exe 缓存；启动后每 20s 重查，DSH 从缺失变为就绪时只在 setup 处于 idle/failed 时补跑一次 `runSetup(true)`，启动时已成功的检查不会被重复触发。设置保存与工作区选择后调用 `syncProfileConfig()`。
- `installMissing(progress?)`：安装/更新缺失插件，coursemap 已安装则始终重放补丁，最后写配置；返回 `{ok,message,logs}`。安装子进程用 `spawn` + `stdio:['ignore','pipe','pipe']`、带超时与 `taskkill /T` 清理，进度通过回调实时写入 `setupState` / app.log。
- `installOne(key)`：单个插件安装/配置入口。
- `applyCoursemapPatches(profileDir)` 在 `src/main/patches.ts`：4 个补丁，按锚点幂等应用；任一补丁失败会让安装返回失败（可重试）。

### 复习资料链路（src/main/study.ts、study-parse.ts、plugin/dsh-study-notes）

- 导入：`StudyService.importPaths` 把原文件复制到 `复习资料/items/<id>/source.<ext>`，写 `meta.json` 并入队；粘贴/拖入图片走 `importImageData`/`importImageBuffer`；限制单文件 100MB。
- 解析：`parseStudySource` 按扩展名分派；DOCX/PPTX 用 `fflate` 解压 + `fast-xml-parser` 读 XML；PDF 用 `pdfjs-dist` 文本层 + 注释/字体线索；图片用 Electron `nativeImage` 规范化为 PNG/JPEG，再调用 `src/main/resources/ocr.ps1`（Windows 内置 OCR）兜底；文本支持 TXT/MD；`document.json` 写完才写 job 文件。
- 插件：`plugin/dsh-study-notes` 以 `inject = ['llm']` 运行，每 3s 调 `tick`，一次处理一个任务；模型取当前 `agentDefaultModel`（回退 `ctx.llm.listProviders()`）；通过 `ctx.get('attachments').saveImage()` 给支持 `inputModalities` 含 `image` 的模型附原图；结果经 `src/shared/study-core.mjs` 的 `normalizeStudyResult` 标准化，写 `result.json` 并更新 `meta.json`；出错写 `meta.error` 并删除 job。源共享模块由 `pnpm build:plugin` 复制到 `plugin/dsh-study-notes/shared/study-core.mjs`。
- 状态轮询：App 3s 快照会读取 `plugin-state.json` 判断 `pluginOnline`；`main/index.ts` 对比 `meta.status` 变化发系统通知（完成/失败，点击跳转并选中对应资料）；`studyService.recover()` 在启动/切换工作区时给停留在 `processing` 的资料补写 job 或重新解析。
- 渲染：`StudyView.vue` 左列表右详情；支持学科筛选/状态筛选/搜索、文件选择、拖拽、Ctrl+V 截图、“给重点出题”按钮（`dialog.info('锐意开发中')`）；API 走 preload 的 `study:*` 和 `renderer/api.ts`。

## 5. 开发/测试命令

```powershell
pnpm install
pnpm test          # vitest
pnpm type-check    # vue-tsc
pnpm build         # pnpm build:plugin + electron-vite build
pnpm dev           # build:plugin + electron-vite dev
pnpm pack          # electron-builder --dir
pnpm dist          # electron-builder（NSIS + portable）
```

- 插件共享模块：改 `src/shared/*.mjs` 后必须 `pnpm build:plugin`，再重装插件并重启 DSH（DSH host 插件模块按版本缓存）。
- 测试文件：`tests/paths.test.ts`、`tests/dsh.test.ts`、`tests/service.test.ts` 等；改动主进程契约时同步补测试。
- 开发提示：本工作区在 Windows 上曾受完整性标签/杀软影响导致 Electron 从 `node_modules` 启动失败；如果遇到类似 `0x80000003`/沙箱错误，可把 Electron 可执行文件临时复制到普通目录运行，或调整文件权限/白名单。

## 6. 用户约定与踩坑

- **git**：在 `feature` 分支本地 commit，**禁止 push**；每次完工只 commit；`.gitignore` 覆盖依赖、构建产物（`out/`、`release/`）、运行数据（`.state/`、`知识地图/`、`笔记中心/`、`*.log`、`.tmp*`）。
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
- **桌面通知**：主进程在 `snapshot` 之后对比上次状态，只对新笔记（baseline 不通知）、通知状态变化为 delivered/failed/gaveup 的笔记、批量导入从 running/pending 变为 done/error、以及复习资料从 processing 变为 done/error 的情况发送系统通知；首次快照只做种子化不通知。点击通知发 `app:navigate`，由 AppShell 跳到对应页面/笔记/资料。开关为 `settings.notificationsEnabled`（默认 true），并可通过 `notifications:test` 测试。
- **主题**：`theme.ts` 中 `buildThemeOverrides(dark)` 给 naive-ui 组件与自定义 CSS 变量（`styles.css` 的亮/暗两套变量）统一配色；`useTheme` 只负责切换 `data-theme` 与持久化，新增 UI 必须走变量，避免写死颜色。

## 7. 当前遗留 / 后续可做

- 把「应用内更新插件」做得更友好（版本比较目前仅对 course-notes 判断；coursemap / memory-evolve 已装即跳过）。
- 导入失败集重试目前只覆盖当前解析结果中的集（快照只保留最近 20 条导入结果）；失败结果更多时需要重新解析链接。
- 安装包（NSIS/portable）尚未在干净机器上做完整回归；开发机 Electron 启动曾受完整性标签限制。
- 第三批待做：插件升级与回滚、数据备份与迁移、安装包完善、新功能（如主动粘贴链接生成笔记）。
- 复习资料后续可做：真实“给重点出题”、题库/错题本、往年卷拆题（当前明确不做）；支持旧版 `.doc`/`.ppt` 需额外的转换方案或引导另存；OCR 只覆盖 Windows 自带语言包。
- `docs/学科词典.md` 保留为参考；旧 NestJS API 文档、Python 脚本、旧脚本已删除。
