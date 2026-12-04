# K0-A2 R2 独立复验

2026-12-05。**R2 的相对路径整改通过。V2 严格固定版本和 schema 的额外门禁仍失败。** 既有独立断言 11/11，作者测试、旧 sidecar 和 Claude 合计 72/72，SDK 校验、TypeScript、stage 与模块边界通过。额外的相对路径与摘要反例通过，另三例确认配置仍能放宽严格版本和归档约束。真实账号、真实模型调用、浏览器与 GPU 共 0 次。产品工作树、Gemini 交付目录与分支均零写。

## 候选与可重现条件

- 固定基线 SHA 为 d85256827169d3d94e91296aeed10276f79b841f，Node 为 24.14.1。
- 直接应用 R2 累积补丁，SHA-256 为 01bb7436a777b889aa3ac8fb13a3ecc1ce6203a489369528153c6f87e655f1bd。
- 从同一基线应用 R1 2f0ea29ef7508e12271664ac324b39c6534069e599296d3cc05a2578e284578d 与 R2-over-R1 114c1505657217c3f285ce1cf36c002adbee5a7481c2d1e97f853c54b5c4ab97。两条路径均验证补丁新增文件存在，比较 651 个文件的字节摘要、权限和 symlink 数值，无差异。排序后的树清单 SHA-256 为 c2e4b408ce5c6dc9b1414de9108d02e3dfced0a79bc9b3074d1eb553778fa3f8。
- 首次用仓内临时目录作 Git 归档副本，git apply 发现父仓库后跳过目标路径。该次结果在 initial-rejected 文件中保留并排除。正式结果取无父仓库的 /private/tmp 副本，确认新增文件确实已应用。
- 理论固定 schema 的实物读取 SHA-256 为 0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675，正式 SDK 包实物为 070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b。构建使用 V16 已安装依赖，构建内核对 SDK 原归档及安装产物。

## R2 范围回归

| 断言 | 实测 |
| --- | --- |
| 默认配置错误 CLI、四段 CLI 或握手、非零版本探针、缺少可解析版本 | 五项均 HTTP 503，合成 turn/start 为 0 |
| CLI 和握手精确为 0.173.0 | HTTP 200，一个合成回合 |
| 0400 清单、0400 的真正固定 schema 归档，合法相对路径 | HTTP 200，一个合成回合 |
| 已配置清单缺失、清单引用绝对或相对路径缺失 | 全部 HTTP 503 MODEL_PLAN_BAD_CONFIG，合成回合 0 |
| 合法相对路径已有文件，摘要不匹配 | HTTP 503 MODEL_PLAN_BAD_CONFIG，版本探针和合成回合均 0 |
| 相对归档缺失，上级目录另有摘要正确同名文件 | HTTP 503 MODEL_PLAN_BAD_CONFIG，版本探针和合成回合均 0 |
| 中断正在运行的版本探针 | 进程已被终止 |
| 套件与构建 | 既有独立夹具 11/11，和 Claude 流式兼容用例一起运行的作者/旧 handler 套件 72/72，安装 SDK/边界测试 2/2，构建和单独边界检查均退出 0 |

## 严格固定策略补充反例

这些反例超出 R2 专修相对归档路径的范围。R1 对应配置逻辑与 R2 相同。实测只触发本地脚本，所有回合计数都是合成计数。

| 输入 | 严格 v2 期望 | 实测与由来 |
| --- | --- | --- |
| 显式配置 0.174.0，合成 CLI 与 initialize 握手均为 0.174.0 | 固定 0.173.0，启动前拒绝 | HTTP 200，一个合成回合。config.ts:37–60 接受任意可解析版本作为显式配置 |
| 0400 清单用版本 0.173.0，声明替代 schema 文件以及该替代内容自己的 SHA | 摘要必须匹配固定基线 | HTTP 200，一个合成回合。config.ts:60–80 允许读取清单提供的摘要用作期望，未再约束为固定 SHA |
| 显式 0400 清单只有版本，不声明 archive 或 schema SHA | 显式验收清单的协议来源字段完整，缺失应在开轮前拒绝 | HTTP 200，一个合成回合。version-guard.ts:81–106 将两字段设为可选，config.ts:76–80 不存在 archive 字段则跳过实物校验 |

R2 可以签收已明确授权的相对路径修复。严格 K0 签收仍需对实际启动配置独立约束固定二进制与 schema，或补齐默认拒绝后重测。既有 A2 版本防偏和 R2 路径防错可作为较窄范围的回归证据。

## A3 R1 兼容与保留限制

基于 R2 真实树的 A3 R1 补丁 SHA-256 为 b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06。git apply --check 通过，随后在独立副本实际应用，wire-recorder.ts 存在，反向检查通过。A3 R1 可干净叠加。A3 或 A6 运行验收由对应工单负责，A2 的构建与测试结果只签 R2 本身。

本轮命令为 node --test --test-reporter=tap server/mimi-sidecar/version-guard.test.ts server/mimi-sidecar/handler.test.ts server/mimi-sidecar/claude-stream-json.test.ts，另复用 R1 独立夹具只跑 independent A2 的十一项。新增五项探针以同一夹具发普通 HTTP 请求，原始回执、版本探针和合成 turn/start 都保存在 additional-controls TAP 及 JSON。构建执行 npm run build，随后执行 npm run check:boundaries 与 node --test --test-reporter=tap tools/build/verify-installed.test.ts。build-identity-sha256.txt 记录实际产物中的 sidecar、游戏入口等摘要。未重复全仓测试或真实浏览器。
