# B3 R2 独立验收

**B3 完整门禁 FAIL，需 R3。** 固定 V16 d85256827169d3d94e91296aeed10276f79b841f。SDK 实测 SHA-256 070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b。分别根据 Git archive 建立两个隔离环境，链接已装依赖，用空付费环境原样运行 Node 24.14.1 及 Bun 1.3.14。只读历史 M1 文件另拷入预计位置。真实模型 0 次，未用用户 29354、前台浏览器或用户存档。

## 交付身份及定向复验

- R1→R2 补丁 SHA-256 e6bb9e2a35b78f8d20102ecb38039cf21fe91970428da02f29f7cf3c4c05e758。对本机 R1 的隔离副本用 patch -p9 和私有 TMPDIR 应用，退出 0。五个可执行目录和密封的 R2 交付逐字节相同。保留首次目录层级计算错误的日志，正式应用看 patch-verify.exit、patch-verify.log、patch-verified-tree.diff。
- 原样 Node 与 Bun 均退出 **1**。15 套 75 条，**52 PASS / 16 FAIL / 7 SKIP / 0 parseErrors**。测试名称、分类、子进程退出码跨引擎完全一致。**其中 1 项失败来自运行器身份自检**，其余 15 条才是已登记的候选规则差异断言。90 项观察层 11 FAIL、39 局部（含历史 M1）、25 阻塞、15 规格建议。53 项绑定套件，正式签收 **0/90**。
- 两份 coverage TSV 字节一致，各有 90 条唯一 AC。两套报告的 expected、actual 和 raw 各实有 90 份，均与 C1 的 90 个 ID 集合相等，每条 actual 有停止点与恢复条件。 [交叉核对](/tmp/elsewhere-b3-r2-qa.nDjc9z/cross-run-readback.json)
- 两条 M1 本地负例分别落 BL-09、PH-02。BL-06/TX-02/TX-04 只签历史文件重用。QS-02 已测正确 U 枚举 view_left，V16 拒绝。QS-07 现分帮助目录子路由及 lgg_knowledge 规格探针，长输入差异仍是本地帮助目录诊断。WB-10 至 WB-15 各有独立规则用例，未直接验证普通录像路径。新增 BL-03、BL-08、BL-10、QS-03 为模块或规则切片。

## 来源门禁的三个实际问题

| 问题 | 证据 |
| --- | --- |
| 精确 V16 被错误拒绝 | candidate-identity.ts 的 game.mjs 固定值 eae0ed…、world-store.ts 固定值 60c436… 与当前 H 工作文件完全一致，却与 V16 Git 对象计算的 4a9cea…、feedc74… 不同，只有 8/10 命中。运行器额外红灯为 8 !== 10。 [两引用链](/tmp/elsewhere-b3-r2-qa.nDjc9z/cross-run-readback.json) · [自检 TAP](/tmp/elsewhere-b3-r2-qa.nDjc9z/node-runner-selfcheck.tap) |
| 已污染的历史仍作局部通过 | 仅改隔离历史 journey 的 V15 候选标识、全零 SDK 和每步 engineSha，保持其余读回及图存在。原样 M1-HISTORY 测试 1/1、退出 0。现有检查缺候选身份、档案摘要和画面来源验证。 [控制数据](/tmp/elsewhere-b3-r2-qa.nDjc9z/stale-history-injection.json) · [TAP](/tmp/elsewhere-b3-r2-qa.nDjc9z/stale-history.tap) |
| V15 stage 可被 V16 wrapper 当普通输入 | 未改 R2 wrapper 接受 manifest 标明 f032b177e9ca79e9b111e980a773389f190db7b6 的正式 V15 stage。无头 Chrome 用临时 loopback 完成九步，退出 0，rev 0→1→1→2→2→2→3→3→4。其原读回未记录被测候选。 [V15 产物身份](/tmp/elsewhere-b3-r2-qa.nDjc9z/wrong-stage-identity.json) · [九步原始读回](/tmp/elsewhere-b3-r2-qa.nDjc9z/wrong-stage-m1/journey.json) · [退出码](/tmp/elsewhere-b3-r2-qa.nDjc9z/wrong-stage.exit) |

交付方汇总的 targetRoot 为 H，且两项固定值匹配 H 当前文件，却把该输入称为 V16。交付汇总 sdkSpec=null、sdkTarballAccessible=true、sdkSha256=null，未提供可验证的 SDK 摘要。独立运行实读了真正固定 SDK 的 SHA。当前候选布尔表达式未用 SDK 核验结果。R3 应分别绑定 Git、源、stage 和历史证据。

## 耐久归档

保留 QA-B3-R2.md、QA-B3-R3-REQUEST.md、patch.sha256、patch-verify.exit/log、patch-verified-tree.diff、cross-run-readback.json、Node/Bun 原始退出和 stdout/stderr、node-runner-selfcheck TAP、stale-history 控制及原始输出、wrong-stage 身份/退出/原始读回和三张典型截图。两套 270 原始报告可压缩一并存，或存一套逐 AC 并保留两套摘要、同一 TSV 核查和原始退出。不要纳入依赖、两份源拷贝、浏览器 profile 或整个 producer。
