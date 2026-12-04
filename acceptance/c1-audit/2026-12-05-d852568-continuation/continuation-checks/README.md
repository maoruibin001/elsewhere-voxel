# V16 K0 世界编辑确定性重放诊断

2026-12-05。固定候选 `d85256827169d3d94e91296aeed10276f79b841f`，独立嵌套检出，开始与结束时 tracked 工作区为空。使用 Node 24.14.1，执行 `--test --test-reporter=tap --test-name-pattern` 从四个固定候选已有文件各选一例。完整命令参数、目录、时间、退出码与输出随附。首轮完全按提交中的测试执行，**4/4 通过**，TAP 总时长 498.5 ms。没有启动浏览器、GPU、实模或原版。

| Node 用例 | 回放结果与反例 |
| --- | --- |
| `src/world/chunk-patch.test.ts:331–374` | 两个新建 chunk publisher 分别重放同一输入：tick 1 放置跨两个块的石材，tick 3 改其中两格成粘土并清除末格，tick 0–5 六组 SHA-256 完全一致。共有三个不同摘要。只改这里的粘土操作为清空后，第一次分歧准确落在 tick 3。状态投影使用实际 chunk 调色板和占格内容。 |
| `src/world/structure-edit.test.ts:176–205` | 持久结构删除／撤销，起始是已有结构；两次重放各自等于 archive，tick 0–2 三个不同摘要。 |
| `src/world/stored-fire-weather.test.ts:120–142` | 新增火源并设置降雨，同 tick 存检查点、下一 tick 撤销；两次重放在 tick 0–2 相等，三个不同摘要。该用例验证权威配置与检查点，燃烧求解器每帧变化由其他用例验证。 |
| `src/world/stored-surface.test.ts:181–203` | 黄铜材质变更、检查点、撤销／恢复；两次重放在 tick 0–4 相等，五个不同摘要。 |

为留下实际哈希，第二次执行加入本目录 `readback-hook.mjs`，只在内存里给上述已有测试的最后一条相关断言后追加 JSON 输出，固定源文件和所有断言均保持原样。第二轮同四例通过。`tick-hashes.json` 保存 chunk 的两份完整重放与被篡改的一份，以及另外三例两次断言一致后的参考数组。原始 TAP 与命令可复现这两个证据层。

先前普通浏览器短段行动日志在 `H/.runtime-cache/qa-v16-locomotion-replay.A7jKls/readback.json` 的 `authoritativeWorld` 有 132 个匹配项，但该段没有写操作且首末世界摘要相同。当前诊断补足了编辑会改变哈希的证据。包含造物、推动、存档恢复的同一条普通玩家旅程，仍需在两台机器比较逐 tick 哈希后才能签 C4。
