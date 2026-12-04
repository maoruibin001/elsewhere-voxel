# Elsewhere 体素版 90/90 终验签收报告

2026-12-05 的专家方案 v2 另以固定 V16 为输入，当前正式对等签收 0/90。本页保留较早基线的原始报告。 [v2 独立验收签收记录](EXPERT-v2-QA-checkpoint-2026-12-05.md)

## 总结论

**FAIL，M5 正式对等 0/90。** 输入基线为 `8a16cbf61387bdffeb1dbc09dbcc5f8eb41e64bf`，门禁修正候选为 `b4ede4d0a8f7ce1f3a3a8a4fbb5eeebb09a43fe7`。90 项都出现在模块声明和报告索引中。正式验收页的 90 项均为「待签收」。本轮有可复现的模块级成果、真实浏览器测量和明确的用户路径及证据缺口。

初始的 `integration` 和 `wo/H` 均为输入基线。修正提交只在 `wo/H`。M5 证据门禁仍失败，因此没有快进 `integration`。

## Gate 1 · Git、SDK、类型与架构

- 初查 `main=ffdb8baebf3a43dc194c32292600eba5ab9df6bc`，主仓库没有 remote，16 个指定 worktree 的 HEAD 均为 `8a16cbf`，逐个 `git status --porcelain` 均无输出。
- `c5f7045..8a16cbf` 共 16 笔提交，每个工单各一笔，均有工单前缀与方括号。严格按能力 ID 清单判断，13 笔使用实际 AC ID，3 笔使用基础设施或汇总标签 `SDK-PIN`、`PARITY-ORIGINAL`、`ALL-90`，记作严格格式例外。
- 固定包为任务指定的绝对路径。独立 `shasum -a 256` 与安装校验均报告 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。`verify-installed.test.ts` 2/2。
- 初始类型检查、构建和边界检查均退出 0。仓库未定义 `verify:sdk`、`typecheck` 脚本，分别直接调用仓库 SDK 校验器和本地 `tsc --noEmit`。`build` 包含 SDK 校验、类型检查和 stage，另执行 `npm run check:boundaries`。
- `game.ts` 清单 22 个领域模块，告警与清单检验覆盖 90 个分配 ID、零重复和零遗漏，排除 AI-02。查看了边界扫描器的 AST 检查，另对声明确定性的模块检查计时、随机、定时和动态导入等调用点。未发现本次点查中的禁用 API 或跨域私有导入命中。能力声明只证明注册归属。
- 过程偏差。验收过程中 H 出现未跟踪的 `.build/` 与 `pnpm-lock.yaml`，保留原物。首次复验 stage 如实标记 `trackedClean=false`，相关浏览器检查拒绝该 stage。为复验建立本地临时隔离副本时，`git clone --local` 自动创建了指向本机仓库的 `origin`，随即删除。这触及了本次「不添加任何 remote」的字面约束。项目仓库的 remote 配置未变，没有执行 push。

## Gate 2 · 测试、重放与断言强度

| 候选 | 实测 |
| --- | --- |
| 输入基线 | `npm test` 退出 1，Node 521 通过、3 失败、1 跳过，共 525 个用例，命令实耗 28.58 秒。失败阻止了串联执行，单独补跑 Vitest 1/1 通过。 |
| 干净修正候选 | `npm test` 退出 0。Node 114 个测试文件、525 个用例，524 通过、0 失败、1 跳过（冷态提交与原生接纳时延样本）。Vitest 1 文件、1 用例通过，合计 525/526 通过。全命令实耗 27.98 秒，最后的架构检查也通过。 |

- 基线失败一是火雨规划测试把省略字段误当作显式 `{proposal:null}`。验收修正明确检查二者并保留全部拒绝分支。另两项失败来自 Web 关卡目录扩展后仍按旧目录位置、旧快照断言，已更新为核对完整目录和固定顺序。
- `game-all-modules.test.ts` 的正逆序用例真实执行两次引导并推进到 60 tick，比较模块顺序与一只动态箱的最终状态。它没有断言全世界逐 tick 哈希。独立的内核、世界存档及火雨重放测试验证了其各自固定日志的哈希与恢复路径，覆盖范围分别见测试源文件。
- E2-11 断言检查西风方向、起雨、无落点拒绝和有效点火提议。Codex RPC 与 Claude stream-json 测例使用协议夹具。当前正常玩家模型路线仍需真实会话核验。

## Gate 3 · 有头 Chrome、正常入口与性能

- 输入基线 `npm run test:browser` 退出 0，原生 WebGPU 空场景 240 帧为 119.558 FPS，p95/p99 9.3/9.3 ms。探针覆盖空场景入口及实际载入资源的指纹。
- 输入基线 `npm run perf -- --headed` 退出 1，28/29。唯一失败 `W-scene-manifest` 在测量前中止，旧断言要求目录只有碎石庭院和测量场景。修正保留 256 操作、256 区块、1,048,576 写入格、世界版本、注册表对象身份与零模拟推进等约束，目录改为校验实际五项。
- 干净候选浏览器及正式性能复验。Chrome 158.0.8127.108，有头模式，实际 stage 清单 SHA 与修正候选一致且 `trackedClean=true`。空场景 240 帧，120.006 FPS、p95/p99 9.2/9.3 ms。普通游戏入口的火雨与检查点恢复、撤销有头回归退出 0，无页面错误；引水来自同源回执夹具，场景渲染和存档操作实际执行。29/29 性能场景全部满足预算，命令退出 0。
- 预算文件与场景文件双向匹配 29/29。以下表格使用 runner 自行评定的样本数及阈值。多个新场景通过 Chrome 直接调用 CPU 领域服务，表中通过只适用于所标负载，不能作普通玩家路径验收。

| 场景 | 样本量 | 实测 / 预算（毫秒，FPS 除外） | 结果 |
| --- | --- | --- | --- |
| B-empty | frameMs 240 | frameMs p95 9.2 / ≤20，p99 9.4 / ≤33，FPS 119.48 / ≥60 | 通过 |
| C-idb-store | commitMs 30 | commitMs p95 1 / ≤350 | 通过 |
| C-phased-step | stepMs 300 | stepMs max 0.1 / ≤6 | 通过 |
| C-terrain-chunk | chunkMs 64 | chunkMs p95 0.5 / ≤120 | 通过 |
| D1-lgg-30floor | compileMs 40 | compileMs p95 0.9 / ≤50 | 通过 |
| D1-material-preview | previewMs 120 | previewMs p95 0.1 / ≤5 | 通过 |
| D1-recipe-storage | copyMs 30 | copyMs p95 1.1 / ≤100 | 通过 |
| D2-dynamic-200 | stepMs 120 | stepMs p95 1.7 / ≤4 | 通过 |
| D2-input | tickMs 240 | tickMs max 1.3 / ≤6 | 通过 |
| D2-overview | overviewBatchMs 200 | overviewBatchMs p95 0.1 / ≤3 | 通过 |
| D3-chunk-surface | workerPrepareMs 80 | workerPrepareMs p95 4.4 / ≤120 | 通过 |
| D3-observation | captureMs 8 | captureMs p95 13.9 / ≤20 | 通过 |
| E1-construction-growth | previewScheduleMs 200；growthTickMs 3600 | previewScheduleMs p95 0.075 / ≤2；growthTickMs p95 0.006 / ≤0.2 | 通过 |
| E1-local-parser | parseMs 200 | parseMs p95 0.001 / ≤1 | 通过 |
| E2-grid-candidate | parseMs 100 | parseMs p95 0.4 / ≤5 | 通过 |
| E3-chat-panel | feedbackMs 24 | feedbackMs p95 17.1 / ≤100 | 通过 |
| F-dynamics-step | tickMs 240 | tickMs p95 0.1 / ≤2 | 通过 |
| F-fire-weather | tickMs 240 | tickMs p95 0.4 / ≤5 | 通过 |
| F-water-field | tickMs 240 | tickMs p95 0.2 / ≤2 | 通过 |
| G1-arena-full | stepMs 240 | stepMs p95 0 / ≤1 | 通过 |
| G1-fixed-match | stepMs 240 | stepMs p95 0 / ≤0.2 | 通过 |
| G2-assembly-preview | previewMs 160 | previewMs p95 1.6 / ≤4 | 通过 |
| G2-damage-propagation | damageMs 200 | damageMs p95 0.2 / ≤2 | 通过 |
| H-local-edit | editMs 200；feedbackMs 200；correctness 200 | editMs p50 21.6 / ≤150，p95 26.9 / ≤350；feedbackMs p95 14.4 / ≤100；correctness meanMin 1 / ≤0.95 | 通过 |
| I-rgb-capture | captureMs 60 | captureMs p95 21.8 / ≤33 | 通过 |
| J-behaviors-20hz | tickMs 240 | tickMs p95 0.1 / ≤1 | 通过 |
| J-rule-schedule | tickMs 300 | tickMs p95 0.1 / ≤1 | 通过 |
| W-flood-town | branchMs 160 | branchMs p95 0 / ≤4 | 通过 |
| W-scene-manifest | loadMs 160；registryLoadMs 160 | loadMs p95 1 / ≤4；registryLoadMs p95 1.2 / ≤4 | 通过 |

## Gate 4 · 90 项证据及反作弊

- 目录 90 个，排除 AC-AI-02。原版 `source.json` 90/90、`readback.json` 90/90。原版读回由机位、来源与等级索引生成，74 条标记为待固定 UE 基线、16 条为 Web 或历史索引。本仓配对目录原版侧未见截图或视频。
- 体素侧规定名称的 `readback.json` 与 `candidate.json` 均为 77/90。13 项使用子目录或夹具文件名等替代证据，严格路径缺口为 AI-04、BL-10、FX-02、FX-03、FX-04、FX-06、PL-01、PL-02、QS-02、QS-07、RL-01、TX-01、WB-01。已有历史证据需按各自候选核对。10 项体素目录有图片，9 项有视频。90 个 AC 根目录的 `diff.json` 和 `verdict.md` 均缺。
- 59 对标准命名文件标记 `deterministic-module-runtime-readback`，候选文件不带 Git 头。收集器中既有真实服务读取，也有常量和未经真实产品路径观察的字段。例如 RC-09 的 `jointSupport:true`，WB-02 结果常量，WB-08 的固定 EBML 头。不能用这些文件代替截图、实际媒体和对照判定。
- 在独立目录运行两条生成命令，以 Node 原生 TS 执行同一仓库脚本。首次生成 coverage 和 HTML 字节一致；再在 scratch 删除上述 59 对文件和索引键，重新收集恢复 59 项，比较 155 份 JSON 语义无差异，HTML 字节一致。该结果证明可重建，覆盖索引不证明功能对等。干净修正候选重新收集和生成均退出 0，`git diff --exit-code -- acceptance` 通过，覆盖索引所列路径无失效链接。
- 审查原版生成器、体素收集器、暗色报告及模型和数据制品的标记。未发现抽检材料把真实 Codex、固定 UE 截图或法务签字登记成已验收。技术证据中存在常量占位，已列明出处和使用限制。

### 工单真实性及确定性抽检

| 工单 | 已核对的内容和证据限制 |
| --- | --- |
| B | 固定 tarball、已安装 SDK 校验与两个防伪用例，WebGPU 探针验证实际资源指纹。 |
| C | v1.77、播种地形 RLE、回合上下文、事务、存档重放、稀疏伴随有断言。全 90 跨域逐 tick 哈希未获证明。 |
| D1 | 结构化 LGG 定义、复用、重复与门洞；12 配方和 1–30 层、材质及库服务可被测试调用。完整目录普通操作与原版配对待取证。 |
| D2 | 复合形状密度、触发、动量与胶囊预检有服务测试。200 体场景是服务负载，未证明对应实景 Rapier 交互与原版完全一致。 |
| D3 | 五档预设、S3 四机位 65° FOV 和表面名册断言可执行。与原版同机位及同拍完整媒体未齐。 |
| E1 | 7200 tick 视野令牌、遮挡、歧义及回执测试。完整选区、预览、撤销的原版普通入口配对待验。 |
| E2 | 火雨授权、只读问答、Codex/Claude 格式及拒绝测试属于本地协议与逻辑证据。干净候选无授权诊断环境的同源状态返回 `configured:false / MODEL_PLAN_NOT_CONFIGURED`。本轮真实出站调用为 0。 |
| E3 | 双客户端游标、失效与撤销通知、伙伴及查询样本。新增变更流的跨端普通入口对应证据不足。 |
| F | 波池、分档、软化、余辉、双槽召回有断言。普通火雨与水另有真实渲染，新增 DynamicsService 在主装配中注册，静态搜索未找到普通产品入口消费该服务。 |
| G1 | 编队、伤害和比赛状态经领域服务测试。普通入口静态搜索未找到对 ArenaService 的调用，胜负整局未获成对证据。 |
| G2 | 34 预制件、连通、预设、乘降、地效和断离有模块测试。普通产品入口未找到对 RobocraftService 的调用。 |
| I | I-04 预滚和恢复拍断言、WebDataset 与重放测试通过其用例。新增实时管线测试反复提交预分配的全零 720p 缓冲，只计内存 ingest；未找到生产调用。历史十分钟离线八通道与短程在线/离线对齐证据不能证明本候选持续十分钟在线实录。 |
| J | 正负例覆盖故障隔离、空间触发、平台和规则。受检解释器处理自定义命令串，无法据此证明原版 QuickJS 语义。 |
| W | 整体目录与关卡服务有测试，沙盒 A/B 和反事实断言独立。WB-08 服务仅提供 WebM 文件头及 JSONL，未证明可播放的无 HUD 视频。 |
| O | 90 项索引可以读取。当前本机已能解析 `537c21c` 对象，不能沿用「对象缺失」旧结论。原版工作目录 HEAD 为 `a4b6489`，素材子模块仍未初始化。监听端口与加载 Prairie 地图的现有进程不足以证明运行固定候选。 |
| H | 22 模块、90 个 ID、29 个场景、13 组报告已核。技术门禁分开记录，正式报告仍为全部待签收。 |

## 外部业主待办

1. 提供明确授权的 MIMI Codex 会话和低成本模型，先从正常入口做一次真实路由确认，再按累计预算复测短命令、开放建造、澄清、取消和回执。保存实际模型、请求关联号、用户可见结果及原始时延。
2. 提供固定素材子模块读权限并初始化素材，在独立检出以 `537c21c` 和固定素材构建、运行、采集。原版 Web 可按自己的入口和 AC 独立复采；Windows 项遵从 D-30 的证据策略。不得将有监听器、历史截图或源码索引登记为固定候选实机截图。
3. 完成 D-29 法务确认。实际查阅的训练数据 manifest 标为 `internal-evaluation-only` 与 `legalReview=pending`。在确认前继续沿用内部试用边界。

## 原始记录

- 输入基线原样位于 `H/.runtime-cache/qa-8a16cbf/`，包含 `gate1.status`、`npm-test.log`、`browser/candidate.json`、`perf.json`、`parity-repro.log` 和 `parity-rebuild.log`。
- 修正候选的干净副本实测位于 `H/.runtime-cache/qa-clean-b4ede4d/`。首次复验的非干净 stage 结果另留在 `H/.runtime-cache/qa-b4ede4d/`，不计入通过成绩。
