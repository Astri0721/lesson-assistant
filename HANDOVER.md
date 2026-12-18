# 课程助手 · 开发交接（Handover）

> 更新时间：2026-12-18。主分支基线已迁移为 Electron 桌面版；分支 `feature` 上完成本次桌面化改造。

## 1. 这一版做了什么

- 删除原 NestJS 后端与独立前端工程，改成单个 Electron 应用（electron-vite 三端：main / preload / renderer）。
- 删除本地 HTTP + SSE 控制台：渲染层通过 preload 暴露的 IPC 调用主进程服务，业务代码直接复用原后端逻辑。
- 用纯 JS（`docx` 库）实现 Markdown→Word，去掉 coursemap 对 Python/python-docx 的依赖；coursemap 的 `convertToDocx` 被补丁改成空操作，Word 统一由桥接插件/App 侧的共享模块重建。
- 桥接插件内置共享模块（`plugin/dsh-course-notes/shared/`，由 `pnpm build:plugin` 生成），并自带 `dsh.bundle.patch`；安装后无需手工 insert，配置通过 profile `cordis.patch.yml` 顶层项写入。
- 新增 DSH 环境管理：检测 `dsh` 命令、DSH Desktop、profile 目录；自动/一键安装三个插件、重放 coursemap 补丁、写入 coursemap 输出目录、开启 memory-evolve `sessionEnabled`、写入桥接插件配置；启动时自动执行一次环境检查。
- 保留六页签功能（概览 / 实时轮询 / 实时总结 / 笔记管理 / 批量导入 / 设置·日志），设置页增加 DSH 环境检测与插件安装面板。

## 2. 目录与模块

```text
src/
├─ main/
│  ├─ index.ts        BrowserWindow 创建；IPC handler；3s 快照轮询广播；启动 autoSetupDsh()
│  ├─ service.ts      原后端业务：控制文件、心跳、前台窗口、日志解析、快照、笔记、导入、withEnginePaused
│  ├─ dsh.ts          DshManager：resolveDshCli / profileDir / status / ensureProfileConfig / installMissing / installOne
│  ├─ patches.ts      coursemap 运行时补丁（提示词、高亮归一化、提示词高亮示例、convertToDocx 置空）
│  ├─ paths.ts        load/saveSettings、buildPaths、DEFAULTS_CONTROL
│  └─ resources/poll-fg.ps1  前台窗口探测（纯 ASCII）
├─ preload/index.ts   contextBridge 暴露 window.lessonApi（IPC invoke）
├─ renderer/          Vue3 + naive-ui 按需引入 + Pinia
│  └─ src/views/      Overview / Poll / Summary / Notes / Import / SettingsView
└─ shared/
   ├─ notes-core.mjs  分块、手册读写、台账、笔记文件、regenerateDocx/Index、save/recategorize/delete/append
   ├─ md2docx.mjs     Markdown→Word（docx 9.x，纯 ESM 异步）
   ├─ bili.mjs        B 站链接解析、合集/分P、单集抓取
   └─ highlight.mjs   ==🟡️高亮== 归一化

plugin/dsh-course-notes/  桥接插件（lib/index.js，shared/ 为打包产物）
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

- `PACKAGES`：coursemap → GitHub Release tgz；memory-evolve → `github:csyangwen/dsh-memory-evolve`；course-notes → 本地 `link:<pluginSourceDir>`。
- `status()` 返回 `{ cli, profile, profileDir, profileExists, patchFile, dshExe, dshExeExists, dshGui, plugins[{key,id,name,installed,version,bundleListed,inserted,configured}], pythonRequired }`。
- `ensureProfileConfig()`：读 `cordis.patch.yml`（YAML 列表）→ 移除三个 id 的旧手工 insert → 写入/合入顶层配置项（coursemap `outputDir`；memory-evolve `sessionEnabled:true`；course-notes 全部路径与开关）→ 内容相同则不写文件并返回「已是最新」。
- `installMissing()`：安装/更新缺失插件，coursemap 已安装则始终重放补丁，最后写配置；返回 `{ok,message,logs}`。
- `installOne(key)`：单个插件安装/配置入口。
- `applyCoursemapPatches(profileDir)` 在 `src/main/patches.ts`：4 个补丁，按锚点幂等应用；任一补丁失败会让安装返回失败（可重试）。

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
- **不要批量杀 node.exe**（会误杀 DSH 运行时 worker）。
- **同一时间只跑一个 DSH 宿主**（多实例会互踩台账/心跳）。
- **coursemap 提示词补丁**依赖其源码里的锚点；升级 coursemap 后如果补丁锚点失效，安装会报错，需更新 `src/main/patches.ts`。
- **Word 生成**：由 `src/shared/md2docx.mjs` 实现（标题/列表/引用/代码块/粗斜体/高亮/等宽公式/管道表格/mermaid mindmap）；coursemap 侧的 Python 路径已禁用。
- **首次启动自动安装**：`main/index.ts` 的 `autoSetupDsh()` 在 DSH CLI 和 profile 存在时后台执行；失败只写 app.log，不弹窗。设置页可手动重试并查看日志。

## 7. 当前遗留 / 后续可做

- 把「应用内更新插件」做得更友好（版本比较目前仅对 course-notes 判断；coursemap / memory-evolve 已装即跳过）。
- 首次启动自动安装失败时的 UI 提示可更显眼（目前依赖设置页状态与 app.log）。
- 安装包（NSIS/portable）尚未在干净机器上做完整回归；开发机 Electron 启动曾受完整性标签限制。
- `docs/学科词典.md` 保留为参考；旧 NestJS API 文档、Python 脚本、旧脚本已删除。
