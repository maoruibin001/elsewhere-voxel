# Gemini 派工与落盘回执

2026-12-05，Gemini.app 1.153.4.1690。用户授权 Gemini 协作。两个工单均在发送前看到 Task、Neon 和已选的 `elsewhere-voxel-wt` 本地项目目录。无需传入玩家存档、凭证或留出题。验收与派工候选为 `d85256827169d3d94e91296aeed10276f79b841f`。

| 工单 | 可见会话名 | 绑定预期落盘目录 | 应交 | 实际回执 |
| --- | --- | --- | --- | --- |
| K0-A | 【Elsewhere v2 K0-A｜度量工具开发】 | `H/.runtime-cache/expert-v2-gemini-a/` | A2–A6 版本拒绝、RPC 记录、回放、trace、账本，只在隔离副本工作 | 先有 `Thinking it through` / `In progress`，随后 `Needs attention` |
| K0-Q | 【Elsewhere v2 K0-Q｜冷启测量与三缺陷回种】 | `H/.runtime-cache/expert-v2-gemini-q/` | A7/A8 采样、逐帧校准及三缺陷测试，零真模 | 已保存本轮任务文本，随后 `Needs attention` |

两个会话的回合内容均显示同一原始错误：

> Something went wrong. The session ended unexpectedly. Please try again. You can restart the conversation from an earlier message.

两个预期目录均不存在，未见 `STARTED.md` 或补丁。窗口未提供稳定的会话 ID/链接，按会话原名和任务 ID 恢复。较早的整单会话也显示同一错误。Gemini 的本地根因未知，系统日志的窄查询未返回能定位该错误的应用条目。结束前另准备了只含固定 V16 与计划、生成 schema 的独立 10 MB 工作目录 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/EXPERT-v2-Gemini-A`。原隐藏副本被目录选择器定位但「Select Folder」禁用。可见位置准备完后 Gemini 窗口已转入既有其他工单，本次未完成新绑定或提交。目录缩小能否恢复回合未得到验证。

恢复时先用隔离目录的实际 `pwd`、`git rev-parse HEAD` 和本地落盘回执确认 Desktop Task 可用，再恢复 A 与 Q 并行工作。两单属于开发通道受阻，尚无候选可退回复修；本轮未消耗修复轮次。产品代码变更仍须等 K0 封存。
