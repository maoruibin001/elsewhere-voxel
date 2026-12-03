# F 单 · 固定步水量场

## 交付与确定性

冻结候选 `eab3dbbb2a151a91298b38a317c3317c59928ec8`，基线 `1d4ec6c7d82474f25206c17af0389be717a72b30`。本轮完成 FX-02 的独立整数格输运闭环。水按相邻两格的地面高程加水深之差移动，四邻接，区域边缘封闭。障碍开关、注水及排水在 `sim` 固定阶段依序执行。障碍保持原有水量并阻断交换，解除后重新排入两侧邻边。已满接收格把多余水量留在供水格，腾出容量后重试。每拍可读总量、实际注入和排出、未满足量及内部搬运量。[实现](../../src/sim/internal/water-field.ts)

湿格周边和变动格触发去重边队列。待处理边留给后续固定步，空闲拍处理零条边。深度、障碍、边及输入队列均预分配，每拍默认上限 8,192 条边，单场最多 100,000 格。热点无逐格对象、全场扫描或新分配。

`node --test src/sim/water-field.test.ts` 通过 7 项。包含关闭障碍、开口进入低地、高地和行边界阻挡、局部工作延迟、输入和接收格饱和、异常输入及跳拍拒绝。两次真实内核运行翻转模块安装顺序，逐 tick 比较完整字段、深度和待处理队列，91 条 SHA-256 全部一致。改变宿主事件的播种，初态摘要相同且最终摘要出现差异。每步同步核对深度求和、会计与输入顺序。严格 TypeScript 和模块边界检查通过。[定向用例](../../src/sim/water-field.test.ts)

## CPU 实测

同一性能场景使用 400×250 整数格和棋盘式初态。在真实 C 固定步驱动下预热 120 拍，随后采样 240 拍。每次确实处理 8,192 条边，共处理 1,966,080 条边，最后一拍实际搬运量 8,192，水量保持 51,200,000 单位。Apple M2 Pro、Node v24.14.1，最近秩统计如下。[性能场景](../../perf/scenarios/F-water-field.ts) · [原始 CPU 样本](../../test-results/F/eab3dbb/node-water-field.json)

| 样本 | p50 ms | p95 ms | p99 ms | 最大 ms | 本场门槛 |
|---:|---:|---:|---:|---:|---|
| 240 | 0.177 | 0.396 | 0.432 | 0.585 | p95 ≤ 2 ms，通过 |

输入为合成格点。执行了本机 Node CPU 测量及实际固定步运行，Chrome、GPU、真实模型调用均为 0。普通入口的显示帧时与游戏端对照待 H 合流后实测。

## 接入和验收状态

### 公共服务适配

候选 `6418a72dc36a8259092d50e29b58f78649d9a32c` 基于 `d9d90db`，沿用 C 在 `5fdd826` 发布的 `field@1` 和 `field-kinds@1`。宿主把 `sim` 加入内核清单，启动后在第一次 `sim` 前用 `configureWater` 配置一个区域。配置拥有独立地形种子、水深、障碍和坐标版本快照，替换校验失败保留上一有效配置。内核从 tick 0 开始，默认区域 tick 与内核一致。非零 `initialTick` 是区域逻辑起点，首拍的区域 tick 是 `initialTick + 1`。`readWater` 和 `waterAccount` 都报告该区域的逻辑 tick。[模块入口](../../src/sim/index.ts) · [服务契约](../../src/contracts/services/field.ts)

`readWater` 复用调用者提供的对象，区分干格、湿格和区域外，未命中保留原值。`waterAccount` 是会分配读回对象的冷接口。`FieldKinds.water.create` 提供独立实例，按调用者给定的连续 tick 步进。实际内核验证默认和非零时钟、`behavior` 到 `sim` 到 `admit` 的读回、冷替换、种子拷贝及首拍关闭配置。7 项原有求解用例和 4 项公共服务用例全部通过，严格 TypeScript 和模块边界检查通过。[新增用例](../../src/sim/water-service.test.ts)

沿用 100,000 格场景和每拍 8,192 条边的预算。新样本走已注册的 `sim` 模块和 `field@1`，240 个 Node CPU 样本的 p50/p95/p99 为 **0.180/0.421/0.565 ms**，最大 1.907 ms，p95 ≤ 2 ms 门槛通过。各拍的工作数和 51,200,000 水量保持原夹具断言。H 曾在上一集成候选 `b624391` 对私有求解路径测得 240 个 Chrome 样本，p95 0.2 ms。此次服务候选仅做 Node CPU 复测。[公共服务原始样本](../../test-results/F/6418a72/node-public-water-field.json) · [H 上一候选 Chrome 样本](../../acceptance/infrastructure/b624391/perf-report.json)

已提交地形和水量事件接纳、C 的持久和撤销链、D2 浸水读取、D3 水面显示及 H 普通入口仍待接线。样本是区域内单层列水量。三维连通水路、跨区、来源身份和恢复另待验证。[F-01 接入约定](../contract-requests/F-01-water-field-service.md)

AC-FX-02 尚无普通玩家入口成对证据。本轮无 FX-03、FX-04、FX-06、DY-01～DY-05 的对照判定。当前 CPU 结果验证局部低地输运、高地屏障和守恒，原版的完整来源与水深语义需要以两侧同场景验收核对。

## FX-02 与 FX-06 的世界水场

`sim` 通过 `water-world@1` 启用一个活动世界区域。现有 `field@1` 配置、计时和读取保留。候选 `8a0e63890bf8d97a93ce78ef0f9f26423e565c84` 在 60Hz 固定步运行实际整数输运。稳定水源按 ID 排序，维持各自目标深度，每步补给受上限约束。删除停止该水源补给，之前流出的水继续按总量守恒输运。重建水源配置可保留同一 ID，精确恢复整个水体则用此前完整快照。 [公开契约](../../src/contracts/services/water-world.ts) · [模块实现](../../src/sim/internal/world-water-session.ts)

宿主将同一世界版本真实变更的体素投影为有界脏列，高地和封闭列阻止通行。几何降低或打开时只重新检查相邻边。冷 `prepare` 验证最多 256 条脏列与 64 个源的请求，拒绝重复、越界、缺少源及旧版本。H 在持久事务确认后的固定 `admit` 发布有效候选，下一 `sim` 同时应用地形和源，已接纳批次落地前快照暂不可导出。读侧可取 `floorMeters`、`surfaceMeters`、活动水深、首达逻辑 tick 和脏列索引。 [定向回归](../../src/sim/world-water-session.test.ts)

`sampleImmersion` 依据实际脚底到身体顶部的竖直区间与该列水体相交程度给出干、浅、浸没及供运动层消费的速度系数。跨格或离开水体后读值随脚底位置改变，速度系数从干地的 1 降到完全浸没的 0.45。D2 实际角色速度和 J 的马及条件行为仍需消费此读值。当前数据模型覆盖单层列水体，分层空洞、跨区域连通、原生水面接触效果和原版删源后的水体细节仍待对照。

16 项定向 Node、严格 TypeScript 和架构边界通过。用例覆盖动态封堵、降低高地后的低盆输运、排队及守恒、真实脚底位置的干浅深、删源及同 ID 逆变更、拒绝损坏快照。JSON 快照保留种子、地貌、来源、各列水量、首达 tick 和未处理前沿。相同快照经两次单独重开与无中断场在连续 61 个比对 tick 的完整摘要一致。存储层的来源事务、检查点与游戏归档仍由 C/H 对接。

同候选的 CPU 测试在 100,000 格和 64 水源下实处理 1,966,080 条边，含多批 256 脏列更新，详细水量会计在每步核对。表内全步含内核相位、求解和持续补给。固定接纳样本只计发布已准备的句柄。原始样本 SHA-256 为 `9bbec5f86760e62994945326ce7ecc361a313b108a06ca2de20df877af6794e2`。 [原始样本](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/F/test-results/F-water-world/8a0e638/readback.json) · [采样脚本](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/F/test-results/F-water-world/8a0e638/run.mts)

| CPU 操作 | 样本 | p50 | p95 |
| --- | ---: | ---: | ---: |
| 固定完整步 | 240 | 0.210125 ms | 0.238833 ms |
| 512 次复用浸水查询 | 240 | 0.016875 ms | 0.072833 ms |
| 固定接纳确认句柄 | 60 | 0.000250 ms | 0.002125 ms |

本轮无真实模型、普通游戏入口、Chrome 水面帧及原版成对截图或视频。H 与 D3 仍需从真实体素场提供地形和湿面，从普通入口分别验收水源、封改、删除撤销、实际玩家速度、马的碰水响应和重开。FX-02 与 FX-06 暂无对等判定。

### FX-02 玩家水源动作

`water-authoring@1` 从受信角色脚底、世界种子和真实地面投影准备 C 的版本锁定事务。首次区域为 48×48 列，水平格间距 0.25 米，高度单位 0.01 米；本地缺省目标水深为 0.50 米，每个 60 Hz 固定步补给最多两个单位。已有档及有残水的活动区域优先复用。新源 ID 从当前请求 ID 确定，受权更新和删除用已有稳定 ID。未知、受阻或离地过远的位置会返回对应的拒绝原因。真实地形候选经 `planTerrain` 规范为有界去重脏列。 [公开契约](../../src/contracts/services/water-authoring.ts) · [正式实现](../../src/sim/internal/water-authoring.ts)

源码 `32358379e24217ddbe2eeaf649ef57a7bf40706c`。19 项 Node、严格 TypeScript 和架构边界通过。回归包括负坐标对齐、已授权水源移动/删除、区域保留、无效地面及容量失败，成功提议可被实际 C 服务接纳。可信地面固定夹具下，240 个 CPU 请求准备样本 p50 为 0.001458 ms、p95 为 0.003209 ms。正式 Raycast、Chrome 玩家端请求时延和真实模型提议由 H/E2 验收。未调用模型。 [定向回归](../../src/sim/water-authoring.test.ts) · [原始样本](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/F/test-results/F-water-authoring/3235837/readback.json)

FX-06 的 D2 接点是固定 `control` 阶段用角色的实际脚底与胶囊总高调用 `sampleImmersion`，并将 `speedScale` 乘到叠加速度区效果后的现有走路速度。`sim` 位于本步 `control` 之后，移动使用上一已完成的水场证据。J 对具体已绑定成员的脚底读取 `immersionMeters` 和 `contact`，其实际碰水停与重开行为仍需普通入口证据。

## FX-03 与 FX-04 的固定步火源和天气

候选 `f497716` 实现单源 25×25 地表网格、圆内四邻接抵达距离和风向速度修正。真实 `WaterWorldService` 在同一固定步先推进，火格直接读水面相对真实地面的位置。降雨达到 0.65 时抑制火格，停雨继续按保留的源龄计算。火盆的附着火焰不进入地表格网。场内闭区、无地表负例、地形变更后保留源龄及两次恢复逐 tick 摘要一致，均有定向回归。原版的降雨颗粒随风，原版点采样只公开雨量、风、实际水深和火暴露，累积湿度另待依据或成对实测核实。[原版字段依据](../contract-requests/F-02-fire-weather-world.md) · [固定步定向测试](../../src/sim/fire-weather.test.ts)

Node 火天气和原水场合计 13 项通过，严格 TypeScript、模块边界和固定 SDK SHA 校验通过。独立 32 源 × 625 格负载包含 4,800,000 次确定性标量水面读取和 240 个固定步样本，p50 **0.1805 ms**、p95 **0.3550 ms**、p99 **1.4662 ms**。这是 CPU 样本，正式有头 Chrome 性能场景随公共服务和预算接入。[原始样本](../../acceptance/parity/AC-FX-03/voxel/fire-weather-core-f497716/readback.json) · [复验脚本](../../acceptance/parity/AC-FX-03/voxel/fire-weather-core-f497716/run.mts) · [候选身份](../../acceptance/parity/AC-FX-03/voxel/fire-weather-core-f497716/candidate.json)

公共 token、C 持久事务和检查点、H 普通指令与 D3 可见原生场仍待接入。普通入口、真实模型、浏览器帧时、原版成对证据和对等判定待验。真实模型调用 0。

### 公共火场与正式性能场景

`1604cad` 将公共 `fire-weather@1` 绑定到当前存档槽。测试从真实模块注册表打开水场和火场，固定 `sim` 中先解水场再更新火格，`admit` 接收的雨风和火源事务在下一 `sim` 生效。关闭后旧句柄不能跨槽发布。按完整快照重开时保留源龄，新的空槽从零开始推进。15 项 Node、严格 TypeScript、模块边界和固定 SDK 校验通过。[公开契约](../../src/contracts/services/fire-weather.ts) · [F 定向原件](../../acceptance/parity/AC-FX-03/voxel/fire-weather-service-154ddd8/node.log)

`899e2f9` 增加正式性能场景。冻结候选 `154ddd8` 的有头 Chrome 158.0.8127.108 实测 32 个火源各 625 格，从真实 67,584 列水场读回 4,800,000 次，水量完全守恒。固定步 240 样本 p50 **0.300 ms**、p95 **0.400 ms**、p99 **0.900 ms**，通过 p95 ≤ 5 ms 的正式门槛。首次构建发现旧 worktree 缺少锁定依赖，恢复锁文件对应的安装后实际构建通过。[原始性能数据](../../acceptance/parity/AC-FX-03/voxel/fire-weather-service-154ddd8/perf-headed.json) · [首次问题与安装恢复](../../acceptance/parity/AC-FX-03/voxel/fire-weather-service-154ddd8/pre-ci-build-error.txt)

本段通过公共运行时和真实浏览器性能场景。玩家文本、存档事务、D3 雨火绘制、真实模型与原版配对仍待联合验收。
