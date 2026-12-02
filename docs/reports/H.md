# H · 合流与独立签收

2026-12-02。最终实测代码候选 `719fe62821e50e7b47de82656b9d23ca469456bc`。其后的 H 提交仅保存报告和验收原始记录。

## 合流

| 工作单 | 工作单提交 | `integration` 实测候选 | H 签收范围 |
|---|---|---|---|
| B | `c70ce08` 代码，`c5577e3` 最终报告与证据 | `c4b9ed3` | 固定 SDK 主游戏接入和独立 WebGPU 空场景，严格 TS/ESM 工具链 |
| C | `63ab2bd` 草案 v0，`9f5161a` 重放实现 | `e6e8d6e` | 通用契约、固定步、播种随机、逐 tick 哈希重放原语 |
| I | `c2bd65e` | `719fe62` | 八通道元数据和帧摘要验核，WebDataset 归档及异常清理 |

B 的报告修正与 C 代码一起合入 `e6e8d6e`。I 已 rebase 到该候选再合流。三次合流均运行 `npm ci && npm run build && npm test` 及真实 Chrome 空场景测试。Node 和 Vitest 通过数依次为 3+1、10+1、15+1。`npm ci` 的审计输出列出 5 个中等级项，安装退出码为 0。Git hook 输出提示 PATH 缺少 lefthook，显式门禁均实际执行。

## Chrome 和运行产物

- 固定归档 SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`，Engine `aca315b7e93a50ce3266c2432e82171bde1073e0`，Modeling gitlink `77f74892193cbf5fc4f57b839b5450b6a0fb60bb`。三个候选都由干净 Git 树构建。Chrome 实际读取的 Modeling WASM 和当前候选清单一致，Rapier 走固定包的内嵌 WASM SIMD 模块，WebGPU 由实际呈现回执确认。[候选身份](../../acceptance/infrastructure/719fe62/webgpu/candidate.json)
- Shader manifest 由固定 SDK 生成。引擎的 shader builder 会把绝对安装路径带入一条 program 标识，每个候选对比自己的清单和运行字节。
- `c4b9ed3` 和 `719fe62` 都从 `/` 的正常文字入口走完 9 步。真实 KCC 进门，保留 `house-1` 加层并登楼，二层拒绝危险撤销，出屋后撤销，关闭浏览器再打开同一存档后改同一原件的门框，最终版本为 4。最终轨迹页面错误为 0，浏览器请求均在同一来源。[轨迹](../../acceptance/infrastructure/719fe62/legacy-text/journey.json) · [最终画面](../../acceptance/infrastructure/719fe62/legacy-text/08-painted-same-house.jpg)

## 时延和帧率

Chrome 158.0.8127.89，Apple M2 Pro，macOS 27.2。空场景为 1280×720，预热 60 帧后取 240 个呈现间隔。每次等待 WebGPU 帧回执。H 从原始间隔重新计算百分位。

| 范围 | 样本数 | FPS | p50 ms | p95 ms | p99 ms | 原始记录 |
|---|---:|---:|---:|---:|---:|---|
| `c4b9ed3` 空场景 | 240 | 120.01 | 8.3 | 9.1 | 9.2 | [原始帧时](../../acceptance/infrastructure/c4b9ed3/webgpu/readback.json) |
| `e6e8d6e` 空场景 | 240 | 120.05 | 8.3 | 9.3 | 9.3 | [原始帧时](../../acceptance/infrastructure/e6e8d6e/webgpu/readback.json) |
| `719fe62` 空场景 | 240 | 120.01 | 8.3 | 9.2 | 9.3 | [原始帧时](../../acceptance/infrastructure/719fe62/webgpu/readback.json) |
| `719fe62` 720p30 双帧合成夹具归档，媒体预编码 | 20 | — | 22.716 | 43.703 | — | [原始耗时](../../acceptance/infrastructure/719fe62/capture-benchmark.json) |

`719fe62` 根入口的文字建屋到已保存可见帧单次为 119 ms。该记录的终点是已保存的可见帧，样本量为 1。下方 200 次专项复测覆盖已有的门框改色。

### 普通入口门框改色专项

在同一个固定候选的根页，通过文字框和发送按钮交替提交红、蓝门框。隔离 Chrome 新档，预热 6 次后连续采样 200 次，两种颜色各 100 次。200 次均验证了同一原件 ID、新的请求 ID、仅一次版本递增、预期颜色及递增的渲染帧编号。页面错误为 0。

| 终点 | 样本数 | p50 | p95 |
|---|---:|---:|---:|
| 玩家输入回显位于可见区域，经过两次动画回调的保守代理 | 200 | 14.4 ms | 15.5 ms |
| 已保存且 WebGPU 帧完成回执后发布的 UI 回复 | 200 | 17.0 ms | 19.3 ms |

采样在 1320×858 的前台 Chrome 窗口执行，成功率 200/200。这组测试记录实际操作、回执、持久版本和渲染帧标识。首个屏幕合成帧的逐次像素测量、其他本地短指令、热配方、开放创作、澄清、区块编辑与完整游戏负载仍需按 §3 分别取证。[200 条原始样本](../../acceptance/infrastructure/719fe62/text-latency/readback.json) · [最终界面](../../acceptance/infrastructure/719fe62/text-latency/final.png) · [复现脚本](../../browser-acceptance.latency.ts)

## 确定性与归档

- H 另用 seed 762、60 Hz、180 条输入的离线夹具，从同一个初态独立重放两次。每次推进 36,000 tick，36,001 个哈希逐项相同。完整游戏世界、物理和渲染重放待验。[夹具读回](../../acceptance/infrastructure/replay-fixture.json)
- I 的 5 项归档测试在合流候选通过。独立 `tar` 读回完整的 720p30 双帧合成样本，重复导出的归档字节一致，改动一个 RGB 像素时报告对应帧和通道。缺通道、漏帧、回读中断、哈希分叉均拒绝发布。清单含 D-29 `internal-evaluation-only` 标记。真实渲染全通道采样 0 帧，真实模型请求 0 次。10 分钟全通道 episode 和在线、离线逐帧像素对齐均待验。[I 报告](I.md)

## M5 与 Owner 待办

逐项复制原版游戏的关卡、内容和行为超出本次可执行范围。对照签收 0/90，90 项没有正式判定。M5 对照报告和成对截图未交付。D1、D2、D3、E1、E2、E3、J、F、G1、G2、W、O 未派发；B、C、I 和 H 的报告已归档。

D-30 的原版基线前置仍为固定素材的读权限、可运行的 UE 5.8 和 MIMI Codex 登录。本机原版 `.egstore` 之外没有 UE 安装，原版仓当前缺 `537c21c` Git 对象，资产目录为空，MIMI 登录未核验。D-29 的模型服务条款法务状态为待确认。
