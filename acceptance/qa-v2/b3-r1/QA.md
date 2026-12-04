# B3 R1 独立验收

固定 V16 `d85256827169d3d94e91296aeed10276f79b841f` 由 Git archive 提取，Gemini 将 90 项登记及可执行工具放入隔离目录。本轮由主控从精确快照复验，使用独立输出位置、空付费环境。真实模型 0 次。

- Bun 1.3.10 重新产生 13 套 60 条断言，38 通过、15 失败、7 跳过，退出 1。90 个 AC 各有三类持久化文件，270 份。按聚合器结果 9 个 FAIL、35 部分规则、25 阻塞（16 普通浏览器、5 实模、2 资产、2 发布环境）、21 规格草案。统计均不是正式对等数。 [Bun 原始总结与逐项](bun-reports/b3-r1-execution-summary.json)
- Node 24.14.1 同候选也退出 1，但因为子进程默认 spec 输出，父程序只解析 TAP/Bun 行，误报 0/0/0 和 47 条未匹配。实际原始 Node 输出含精确成功与失败。不能把 Node 生成的逐项 JSON 当有效结论。 [Node 聚合](node-summary.json) · [Node RC-02 控制](ac-rc-02.raw.log)
- 新版独立 wrapper 真跑普通本地造屋、走动及档案旅程九步，退出 0，未用实模。命令和网页原始读回保留。主控另走隐藏内置浏览器子集，能走进一层。 [本轮 wrapper 实跑](m1-wrapper-fresh/journey.json) · [隐藏内置浏览器](../in-app-v16-prairie/README.md)
- RC-04：固定 U 的 `tools/robocraft/presets.py:287–305` 可复核 4 基准+3 扩展。V16 服务清单只有四条，差异有本地规则复验，仍缺普通入口逐一可驾/静态分支。
- QS-02：R1 测试用了 `view`，固定 U 的 `ue/Plugins/LevelControlRuntime/Source/LevelControlRuntime/Private/LCSemanticQuery.cpp:62–64` 实际枚举是 `view_left`。独立用正确值也得拒绝，产品差异成立。R1 原断言自身需更正。 [正确参数实际读回](query-orders.json)
- QS-07：固定 U 的 `tools/lgg/knowledge.py:34–40` 允许到 2048 字符，真实端点是 `tools/lc/mcp_server.py:328–333` 的 `lgg_knowledge`。R1 用体素帮助目录的 203 字符触发 180 上限，证明此本地目录差异。仍需区分 `lc.help`/知识检索工具并补普通入口或等价路由。
- M1 两条真实句子本地解析断言失败被聚合结果压在 BL-06/TX-02/TX-04 的历史正向匹配之下，没有正确映射逐 AC。另有 WB-10..15 六项共享单断言，不能视为六项各有独立复验。运行器把基线常量写入报告但没有核验输入的 Git/产物来源。本轮独立固定源码因此可以解释结果，通用验收器仍需加候选身份门禁。

狭义成功包括 Bun 退出传播、270 份实际文件、现成 wrapper 可运行。B3 完整验收仍失败，待 Gemini R2 修复工具自身，继续补普通路径覆盖；当前 0/90 正式对等。
