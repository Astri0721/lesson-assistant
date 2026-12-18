# dsh-course-notes

课程笔记自动交付桥（DSH host 插件，零第三方依赖）。

## 它做什么

`dsh-video-coursemap` 把每节课的知识笔记追加进 `<outputDir>/.state/manuals/<学科>.md`。
本插件定时读取这些手册，识别**新增笔记**，然后：

1. 在 `notesDir/<学科>/<时间戳>-<标题>.md` 落一份单篇 Markdown 笔记（带 YAML 头）；
2. 调 `dsh-memory-evolve` 注册的全局工具 `de_session` 新建一个 DSH 会话
   （`action: 'spawn'`，`cwd` = `deliverCwd`，provider/model 取 `agentDefaultModel` 当前选择），
   把「2 行任务说明 + 笔记原文」作为首条消息投递进去，再用 `action: 'rename'` 把会话改名成
   `课程笔记 · <视频标题>`、别名设为学科名；
3. 交付成功后可选发一条网页站内通知（`de_channel_send` 的 `channels: 'web'`）；
4. 只要手册里有新增内容（无论是否开启投递/是否在批量导入），就用内置的纯 JavaScript 转换器
   重建该学科的 `学习手册.docx` 和 `课程总览.docx`，不再依赖 Python 和 python-docx。

面板（课程助手桌面 App）通过控制文件 `<stateDir>/app-control.json` 和心跳文件
`<stateDir>/engine.json` 与本插件联动；批量导入任务文件为 `<stateDir>/import-job.json`。

## 幂等与失败语义

- 台账主键 = **学科 + 归一化标题**（不是内容哈希）。原因：coursemap 对同一视频重新处理时会重新生成
  笔记（同标题、不同措辞、不同哈希），用哈希做主键会把同一节课交付两次。哈希仍写入台账，作为
  「这一版内容」的留档。
- 首次启动把已有笔记记为 `baseline`（只落文件、不建会话），除非 `deliverExisting: true` 或手动调
  `course_notes_deliver { mode: 'all' }` 回灌。
- 交付失败：记 `failed` → 下轮重试，累计到 `retryLimit` 置 `gaveup`，只记日志不刷屏；笔记不会丢，
  随时可手动交付。
- 手册文件 mtime 距今 < `settleMs` 时跳过本轮（coursemap 是整文件原子写，避免读到中途态）。
- 每轮最多开 `maxDeliverPerPoll` 个会话（默认 1），其余排队到下一轮。

## 工具

| 工具 | 作用 |
| --- | --- |
| `course_notes_status` | 配置回显 + 台账统计（delivered / baseline / failed / gaveup）+ 最近一轮与最近错误 |
| `course_notes_deliver` | 手动交付：`{ mode: 'pending' 或 'all'，可选 title / subject / limit }` |

## 依赖

- `tools` 服务（声明式注入）：用来 `ctx.tools.get('de_session')`（省略 scope = 全局视图）。
- `dsh-memory-evolve` 的**「会话编排」运行时开关必须打开**（`sessionEnabled: true`），
  否则 `de_session` 未注册 → 交付失败并在 `delivery.log` 里写明原因。

## 安装方式

优先使用「课程助手」桌面 App 的「设置 → 一键安装并配置插件」：App 会用
`dsh plugin --profile <profile> add link:<本目录>` 安装本插件，并在 profile 的 `cordis.patch.yml`
顶层写入配置项：

```yaml
- id: dsh-course-notes
  name: dsh-course-notes
  config:
    manualsDir: '<outputDir>/.state/manuals'
    notesDir: '<笔记中心目录>'
    stateDir: '<数据目录>/.state'
    deliverCwd: '<数据目录>'
    outputDir: '<知识地图目录>'
    deliverEnabled: true
    deliverExisting: false
```

本包自带 `dsh.bundle.patch`（`cordis.patch.yml`），安装后由 DSH 自动启用，无需再手工 insert。
`shared/` 下的 `notes-core.mjs`、`bili.mjs`、`highlight.mjs` 是随包发布的自包含版本，
由根目录 `pnpm build:plugin` 生成；改共享源码后需要重新生成并重启 DSH（host 插件模块有缓存）。

- 配置覆盖请写在 `cordis.patch.yml` 的顶层配置项中（同一 `id` 会合并，别在 `insert` 里复制一份）。
- 开关 `deliverEnabled: false` 时仍会落单篇笔记文件、同步 Word，只是不新建会话；可在控制台
  「实时轮询」里随时切回，或调用 `course_notes_deliver` 手动补交付。
