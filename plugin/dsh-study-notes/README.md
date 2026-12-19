# dsh-study-notes

课程助手的“复习资料”插件。它轮询工作区 `复习资料/jobs/` 下的任务，读取 App 解析好的
`items/<id>/document.json`，调用当前 DSH 模型整理成摘要、重点、公式、术语和易错点，
写入 `items/<id>/result.json` 并更新 `meta.json`。

- 只根据导入资料整理；重点区分“老师标注（teacher）”和“AI 判断（ai）”。
- 图片资料在模型支持视觉输入时随消息附图；同时带上本机 OCR 文字兜底。
- 心跳写到 `复习资料/plugin-state.json`，App 据此显示插件在线状态。
- 运行日志写到 `复习资料/plugin.log`。
