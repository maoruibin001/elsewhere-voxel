# K0-A2 R3 独立终验

**PASS，针对 V16 上 A2 R3 的固定版本与协议归档范围。** 测试源码以 `d85256827169d3d94e91296aeed10276f79b841f` 加累计补丁 `ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865` 固定。增量补丁 `256178d3fd139e92cdf61ea320359cdfc7eeeb5af8ef55435630cd8573b5cf80` 叠在 R2 `01bb7436a777b889aa3ac8fb13a3ecc1ce6203a489369528153c6f87e655f1bd` 后的整棵源码树与累计结果相同。

## 版本、schema 与真实入口

| 检查 | 独立结果 |
| --- | --- |
| 显式 0.174.0，受控 CLI 及握手都声称 0.174.0 | HTTP 503 `MODEL_PLAN_BAD_CONFIG`，0 版本探针，0 合成 `turn/start` |
| 替代归档及清单自报摘要 | 同上 |
| 清单只含版本 | 同上 |
| 相对缺路径、上级有同名实物、摘要不符 | 均 503；上级归档不能代替清单目录的路径 |
| 只读完整清单和只读固定归档 | HTTP 200；正常 stage sidecar 路由发出 1 次明确记录的合成回合并收到预期 `paint-door` 结果 |
| 已安装的真实 CLI | 空 HOME 与 CODEX_HOME 环境中只运行 `--version`，真实 0.173.0；实际二进制摘要 `c1b28ffe0db1902e6b4e0c8c7df8c028cd0f4509e248ed13e0008bd3923df6f2`，与固定环境清单相同 |
| 已安装 CLI 的真实 schema | 离线 `generate-json-schema --experimental` 有 484 个文件，与固定归档每个路径及 SHA 均匹配。归档实物 SHA-256 `0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675`。默认生成只有 332 个文件，用明确的实验协议参数复现完整基线 |

## 构建和兼容性

- TypeScript 与实际 `npm run build` 退出 0。固定 SDK 原包 SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。SDK 安装与架构门禁 2/2。
- 交付、handler 与 Claude 兼容测试 74/74。独立普通 HTTP 和子进程清理 16/16。A3 R1 补丁 `git apply --check` 退出 0，此次兼容性结论限于独立应用检查。
- 实际读取的 stage 为 `sdk-stage-F3q4bm`，sidecar SHA-256 `a44bf9d3f44d5544413a4180f671103ae98209df896011694e9d48a16294d306` 与构建清单相同。stage 的 Git HEAD 是固定 V16，`trackedClean:false` 反映已应用但未提交的隔离 QA 补丁。补丁和可执行文件均另有冻结摘要。
- 标准实模发布仍要求显式安装并以 `EW_MIMI_ENV_MANIFEST` 指向随候选发布的清单。R3 兼容入口在未指定清单时执行固定版本校验，但不读取归档。独立实测明确使用发布说明的清单安装法。此次真实模型调用为 0，未验证账号授权或正式上线环境。

复查 [补丁等价与身份](frozen-inputs.log)、[定向兼容 TAP](tests.tap)、[独立探针 TAP](independent.tap)、[实际构建](build.log)、[真实 CLI 导出对照](installed-experimental-schema-exact-diff.json)、[标准安装阶段读回](qa-install-stage.json)。
