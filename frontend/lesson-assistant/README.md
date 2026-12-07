# 课程助手 · 前端（lesson-assistant）

Vue 3 + TypeScript + **naive-ui** + Pinia + Vite。六页签控制台，API 契约与旧面板（web/server.mjs）完全一致。

## 常用命令

```bash
pnpm dev        # 开发：http://127.0.0.1:43131，/api 代理到 43130（后端）
pnpm build      # 类型检查 + 生产构建 → dist/
pnpm preview    # 预览 dist
```

> 43131 是 strictPort；后端为 backend/ NestJS（NestJS 12）。生产形态：后端静态托管 dist 并跑在 43130。

## 目录

```
src/
├─ App.vue                    布局：状态条（运行/暂停/离线 + 生成开关 + 启动引擎）+ 六页签
├─ main.ts                    入口（naive-ui 按需注册，见 plugins/naive.ts）
├─ plugins/naive.ts          按需引入：显式注册 35 个用到的组件（Q4=B，chunk 1.45MB→724.7KB）
├─ styles.css                 全局样式 + Markdown 预览样式（mark/table/math/mono）
├─ types.ts                   API 类型（按后端实际响应编写，改契约要同步）
├─ api.ts                     fetch 封装（getState/postControl/notes/import/logs/engine）
├─ stores/app.ts              Pinia：快照（SSE 每 3s 刷新）、笔记选择、导入状态、日志
├─ utils/md.ts                Markdown → 安全 HTML（表格 / ==🟡️== / $…$ / 列表 / 围栏）
└─ views/
   ├─ OverviewView.vue        概览（统计卡片 + 学科表 + 台账）
   ├─ PollView.vue            实时轮询（前台窗口 + 三根滑杆热改 + poll.log 流水）
   ├─ SummaryView.vue         实时总结（五阶段流水线 + 最新笔记预览）
   ├─ NotesView.vue           笔记管理（列表/编辑/预览/改学科含新建/删除/重新投递）
   ├─ ImportView.vue          批量导入（粘贴链接→解析→勾选→进度/取消）
   └─ SettingsView.vue        设置/日志（环境表 + engine.json + poll/delivery 日志）
```

## 约定

- 组件一律 naive-ui（n-card/n-data-table/n-slider/n-switch/n-progress/n-log…）；不引第三方 UI 库。
- 状态全走 Pinia（stores/app.ts），视图不直接 fetch。
- 后端契约：/api/state 全量快照、/api/events SSE、/api/control、/api/notes/:id、/api/import/*、/api/logs、/api/engine/start（详见 ../../docs/面板API.md）。
- 生产部署：pnpm build 后由后端（backend/）静态托管 dist。
