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
3. 交付成功后可选发一条网页站内通知（`de_channel_send` 的 `channels: 'web'`）。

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

## 安装（本工作区）

```powershell
dsh plugin --profile web add "file:E:\课程助手\plugin\dsh-course-notes"
```

然后在 `C:\Users\13914\.dsh\profiles\web\cordis.patch.yml` 的补丁列表里 insert 一行
（**本包刻意不带 `dsh.bundle.patch`**，避免与用户补丁层重复 insert 同一 id）：

```yaml
- insert:
    - id: dsh-course-notes
      name: dsh-course-notes
      config:
        manualsDir: 'E:\课程助手\知识地图\.state\manuals'
        notesDir: 'E:\课程助手\笔记中心'
        deliverCwd: 'E:\课程助手'
```

改代码后必须**重启 DSH**（host 插件模块有缓存，不会热重载）。
