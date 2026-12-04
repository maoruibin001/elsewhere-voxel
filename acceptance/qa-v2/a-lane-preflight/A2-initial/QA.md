# K0-A2 初次独立复验 · FAIL

- 2026-12-05，基线 `d85256827169d3d94e91296aeed10276f79b841f`，候选是 `A2-codex-version-guard.patch` SHA-256 `c89be162548386a71d1dd125f8f576270f2eb66dc21efb4f5713d1495e68de57`。从精确 Git archive 解到独立目录，执行 `git apply --check` 和 `git apply`。保留只读补丁副本。没有写开发工作树。
- 补丁自带 4 项 Node 测试全过。独立从 loopback sidecar HTTP 接口发命令，用定制假 CLI 记录 RPC。6 项通过 3，失败 3。两轮都没有调用真实模型、读取凭证、打开浏览器或运行 GPU。

| 验收点 | 期望 | 实际 | 判定 |
| --- | --- | --- | --- |
| 正常配置没有两个新增 pin 环境变量，假 CLI 版本 0.174.0 | 启用固定基线或因缺 pin 配置拒绝，版本验证通过之前不能开轮 | HTTP 200、假 CLI `turn/start` 1 次、`--version` 0 次 | 失败 |
| 已设置 pin，CLI 报 0.173.0.1 | 拒绝，假 CLI `turn/start` 0 次 | HTTP 200、假 CLI `turn/start` 1 次、`--version` 1 次 | 失败 |
| CLI 完全匹配，初始化 user agent 报 0.173.0.1 | 拒绝，假 CLI `turn/start` 0 次 | HTTP 200、假 CLI `turn/start` 1 次、`--version` 1 次 | 失败 |
| CLI 输出匹配但退出码非 0 | 拒绝且不开轮 | HTTP 503、假 CLI `turn/start` 0 次 | 通过 |
| CLI 无可解析版本 | 拒绝且不开轮 | HTTP 503、假 CLI `turn/start` 0 次 | 通过 |
| CLI 和应用握手完全匹配 | 一次假轮成功 | HTTP 200、假 CLI `turn/start` 1 次 | 通过 |

源码解释与实际一致。`config.ts` 的 `pinnedCodexVersion` 为可选，`codex.ts` 按真值调用守卫。`version-guard.ts` 从任意文字中提取第一个版本子串，四段版本中的前三段被当成完整版本。另有静态待核分支。manifest 的 schema SHA 当前只校验十六进制格式，未校验与固定归档的一致性。超时路径本轮未跑。

首轮测试准备记录 `setup-attempt.*` 只记录隔离目录被父仓识别，导致补丁应用未落到该目录的操作问题；建立独立 Git 目录后已确认 `git apply --check`、补丁文件存在和 4 项测试通过。三项独立失败来自精确已应用补丁的真实 Node／loopback 流程，完整原始数据见 `independent-readback.json` 与 `independent-tests.tap`。
