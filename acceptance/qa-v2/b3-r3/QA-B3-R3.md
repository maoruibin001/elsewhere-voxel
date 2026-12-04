# B3 R3 独立终轮回执

**总门禁 FAIL。R2 的主要回归已修，R3 的可信运行来源仍不能签收。** 固定候选 V16 d85256827169d3d94e91296aeed10276f79b841f，固定 SDK 实读 SHA-256 070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b。精确 Git archive 独立准备，真实模型 0 次，未启 V15、用户 Chrome 或 29354。

## 身份与原样运行

- R2→R3 补丁 SHA-256 957a35934701055ac74c3ad7896a81385bb96cb2565ea68307bd57c8e34f5328。对固定落盘 R2 隔离副本应用退出 0，runners、cases、catalog、harness、m1-bundle 五目录逐字节重建与交付一致。冻结并在完测后复核的 31 个输入无漂移。 [冻结输入](/tmp/elsewhere-b3-r3-qa.rtuI6n/input-source-frozen.json) · [补丁原始输出](/tmp/elsewhere-b3-r3-qa.rtuI6n/patch-verify.log)
- Node 24.14.1 与 Bun 1.3.14 原样均退出 **1**，15 组 **56 PASS / 15 产品规则 FAIL / 7 SKIP / 0 解析错误**。工具对该干净环境报来源绿。两套用例名、退出码、分组和逐 AC TSV 完全一致，各真实 90×3 文件与 C1 集合相同，全部有停点、恢复条件。53 个 AC 绑定套件，90 项中 11 个 AC 观察到规则差异、39 局部、25 阻塞、15 规格草案。正式签收 **0/90**。 [Node 输出](/tmp/elsewhere-b3-r3-qa.rtuI6n/node.stdout.log) · [Bun 输出](/tmp/elsewhere-b3-r3-qa.rtuI6n/bun.stdout.log) · [交叉读回](/tmp/elsewhere-b3-r3-qa.rtuI6n/cross-run-r3.json)
- 453 项固定清单中所列文件与 Git 对象完全相等，真实 Git 树有 649 个跟踪文件。未列项目包含 runtime/doorway.meshbin 等产物输入，因此可称 453 项清单完整匹配。普通不在 R2 旧指纹中的 camera.ts 单改，精确被 R3 识别。 [清单核对](/tmp/elsewhere-b3-r3-qa.rtuI6n/manifest-verification.json) · [源码/历史控制](/tmp/elsewhere-b3-r3-qa.rtuI6n/controls/identity-readback.json)

## R2 已修项与 R3 新反例

| 范围 | 独立实测 |
| --- | --- |
| 显式物理路径的旧 V15 stage | 调用原样包装器非 dry-run，退出 2 且 STAGE_IDENTITY_REJECTED_BEFORE_SPAWN，无输出目录。真实 V15 /game.mjs 虽与 V16 之一相同，manifest 的 f032b177… 仍被拒，未启动它。真 V16 dry-run 通过 488 项。 [V15 错候选](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/wrong-canonical.stderr) · [V16 真产物](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/positive-canonical.json) |
| 假旧历史 | 干净 M1 归档核对 11/11。把隔离 copy 的候选改 V15、SDK 改全零，原样 M1-HISTORY TAP 失败并退出 1，明确给实物差异与元数据矛盾。 [原始 TAP](/tmp/elsewhere-b3-r3-qa.rtuI6n/controls/stale-history-r3.tap) |
| **实际运行资源可伪装为已验证** | 仅改测试副本的 index.html，工具仍 stageVerified=true、488 项、exit0。然后改编译后的 /game.js 并更新该副本自己 manifest 里的摘要，还是 488 项、stageVerified=true、exit0，报告只读回 manifest 的新实算摘要，没有外部可信锚。wrapper 现将磁盘标签追加为 LIVE_NORMAL_UI_VERIFIED，未实际校验 HTTP 响应资源字节。 [入口摘要](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/index-digests.txt) · [入口控制](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/changed-index-canonical.json) · [编译产物控制](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/self-declared-js-dry.json) |
| **常见绝对路径静默跳过 wrapper** | macOS 上用 /tmp 绝对路径执行包装器，错误 V15 退出 0，stdout/stderr 为空、没有校验，也没有启动。用同一文件的 /private/tmp 实路径再次执行得到有效拒绝。判断执行入口使用 resolve(argv[1]) 与 import.meta.filename 字符串比较，未同样处理符号链接。 [错误成功退出码](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/wrong-live.exit) · [真实路径拒绝](/tmp/elsewhere-b3-r3-qa.rtuI6n/stage-controls/wrong-canonical.exit) |
| **SDK 已安装内容尚未验证** | 真 tar 与正确已装依赖关联时报告 VERIFIED，错 tar 实际报告 DIGEST_MISMATCH 并拒绝。独立目录完全没有依赖，或者仅添加同版本的 package.json、无任一 WASM，都照样 candidateVerified=true。当前状态只能证明固定 tar，不能由安装版本文本提升到运行 SDK 身份。 [SDK 正负对照](/tmp/elsewhere-b3-r3-qa.rtuI6n/controls/sdk-isolated-mismatch.json) |
| **历史断言会被误分为产品规则失败** | 静态复核：来源标志仅计算 candidateIdentity 与 runner-selfcheck，productRuleFailures 从全部失败中只减 selfcheck；实际存在于其他套件的历史身份拒绝会进入产品失败分数。干净同构运行的 15 条规则红仍可使用，不用故意弄坏整套来重复跑。 [来源与失败分数](/tmp/elsewhere-b3-r3-qa.rtuI6n/producer/runners/run-all.ts:244) |

隔离质量控制只在已封存源或 stage 的副本上改动诊断标记。原样 V16 入口证明是文件身份校验，未为失效的全来源门禁再跑一次真实 Chrome。当前保留 R3 已经修复的 Node/Bun、旧 V15 物理路径拒绝、历史摘要拒绝与源文件差异检测。结束本轮返工。将仍需验收的标准交给主控：独立锚定实际发行资源和安装 SDK，HTTP 实物匹配后才允许实时身份标签，软链入口明确执行或失败，历史来源失败单列。仅有确切新候选与这几项通过证据时恢复。
