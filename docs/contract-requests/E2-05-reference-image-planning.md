# E2-05 · 参考图规划

能力 AI-03。建议由 `planner@1` 的可选 `ModelPlanOptions.imageInput` 接收 `{ mode: 'analyze' | 'author', references: readonly Blob[] }`。`ModelResult` 增加 `{ kind: 'image-analysis'; message: string }`。图像由浏览器附在当前已经明确提交的一回合，纯图提交使用分析模式。分析时服务端和浏览器只接受只读分析或澄清。`author` 由宿主根据本回合的玩家文本明确授权，图像内容永远不能设置此字段。

源图的桌面惯例为最多四张 PNG、JPEG 或静态 WebP。传输前每张重新绘制为 PNG 或 JPEG，最长边不超过 2048 px，编码大小不超过 1 MiB。保持组内顺序，不能将用户路径、URL 或原文件名用于模型输入。侧车通过普通同源 `/api/model-plan` 的有界 multipart 接收独立图像部分，在其受控临时目录材料化后发往 Codex `localImage` 输入，结束、拒绝及取消均清理。相同请求编号须同时匹配文本、协商、图像模式、图像数量、顺序及字节摘要。

成功的图片规划继续用与结果一致的同一回合原文做证据。原始或编码图像、系统文件路径不进入回执、终端日志、历史或 episode。真实模型不可用、拒绝或图像格式失败时由应用保留用户草稿，不能绕去本地指令或自动改为无图请求。
