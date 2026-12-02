# B · 固定 SDK、工具链与启动门禁

2026-12-02 · W0 基础设施。冻结实测源码 `c70ce08685675b6193d71c819ac13ba3abd3ea2c`。报告提交只增加证据和说明。B 无功能 AC 分配。

## 交付

- `npm ci` 从任务指定的本机固定 `file:` 归档安装 ForgeaX。启动前使用归档 SHA-256、安装版本、npm lock SHA-512 和关键运行时字节校验。Engine 为 `aca315b7e93a50ce3266c2432e82171bde1073e0`，Modeling gitlink 为 `77f74892193cbf5fc4f57b839b5450b6a0fb60bb`。归档 SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。
- `npm run build` 运行 strict TypeScript 检查，再使用 esbuild 产出浏览器 ESM。stage 根据 SDK 内各 package 的 exports 生成 import map。锁定包的 `buildEngineShaderTemplateManifest({ hdrpSsao: true })` 从所附 shader 源生成 `shaders/manifest.json`。干净 npm 克隆生成并由 Chrome 读回的摘要为 `2802a1acd43f73c0b3926bb5041eb0fa99018c307a7817c0ab9995a99152b0ec`。Builder 将 `ray-screen-probe-atlas.wgsl` 的绝对安装路径用作一项 program 标识，所以跨目录发布的完整 JSON 摘要可能不同；以每次候选清单记录的实际发布字节复核。
- `npm run dev` 组装后只监听 `127.0.0.1`，端口默认 29341，可通过 `EW_PROBE_PORT` 指定。根 `/` 保留现有游戏入口。空场景入口为 `/runtime/empty.html`，只读结果位于 `#probe-readback`。`python3 runtime/stage.py --sdk <固定归档>` 复用同一组装路径。原 `launch.py` 和 legacy CI 三参数路径继续可用，历史语音资源安装仍属原启动路径。
- `runtime/bootstrap.ts` 的 `createAppContext(canvas)` 提供同 realm 的 World、资产注册表、Renderer 和 Rapier；注册 `onFixedUpdate` 的系统可由调用方按 1/60 s 调用 `stepFixed`。签名已与 C 对接，可在 H 接线时加契约的类型级约束。现有根游戏继续走自己的装配和时钟。
- `npm test` 运行 Node 测试及 Vitest 的 `*.vitest.test.ts`。H 可从 `npm run build` 的最后一行取得 stage 路径，再执行 `npm run test:browser -- --stage <路径> --out <目录>`。stage 的 `candidate-manifest.json` 记录锁、CLI、引擎、JS、WASM、shader 和 Pack 字节身份。

## 实测

| 验证 | 结果 | 证据 |
|---|---|---|
| 干净本地 clone | `npm ci --no-audit --no-fund --prefer-offline`、`npm run build`、`npm test` 全通过。162 个包，Node 3 项，Vitest 1 项。构建前后 git 状态为空 | [候选](../../runtime/evidence/w0/candidate.json) |
| 固定包校验失败路径 | 实际启动 `runtime/stage.py --sdk` 指向修改过的隔离 fixture，进程返回 1，未写 stage、未启动监听；固定档案本体另行核对未改动 | [Vitest 回归](../../tools/build/verify-sdk.vitest.test.ts) |
| WebGPU 空场景 | 桌面 Chrome 158.0.8127.89，Apple M2 Pro，1280×720。预热 60 帧，采集 240 个连续 `requestAnimationFrame` 间隔，每次等待对应真实 WebGPU receipt 完成。119.98 FPS，p50 8.3 ms，p95 9.1 ms，p99 9.2 ms。FixedUpdate 顺序 1–300 | [截图](../../runtime/evidence/w0/empty-webgpu.png) · [原始帧时](../../runtime/evidence/w0/readback.json) |
| 根入口兼容 | 同源码的本地工作树候选从 Chrome 的文本框建屋，走过门洞、加层并登楼、尝试危险撤销、安全撤销，正常关闭 Chrome 后重开并改同一原件门框。9 步完成，页面错误 0。建屋提交至已保存可见帧单样本 147 ms | [根入口轨迹](../../runtime/evidence/w0/legacy-text-journey.json) |

根入口兼容回归来自同一提交的初次 stage。工作树另有未跟踪文件，此项用来检查已有用户路径。空场景证据来自干净 npm clone。其首个 ready 帧耗时 936.7 ms，为单次冷启动观测。根入口单样本未计算百分位。空场景 FPS 只覆盖 W0 基础场景，游戏负载与长时性能由 H 后续签收。

## Modeling 与浏览器身份

| 产物 | SHA-256 与实测 |
|---|---|
| 本机固定 tgz 的 Modeling WASM | `09c99855a521b5c69a8eb25d7a62a988d67732fd0100cdccb92eabddcc021003`。Chrome 响应体的字节和安装产物一致 |
| 原 CI Core 的 Modeling WASM | `6a4ad6bb370935b410ffcab0e2155704b3c919a07c064e255fa9220200073460`。直接对本机保留的 CI 解包文件执行 `shasum -a 256` |
| Chrome 所用 Rapier | 固定 SDK 的 `rapier-simd.mjs`，响应 SHA-256 为 `6831f5e4b55a1e682b3f395b1f1308e607ada69d4da62006681eb7260f3eeec9`。该模块内嵌 Wasm，可从其 Base64 载荷独立得到 SHA-256 `bbdcd8d7e4d6b007c36b58bae90f8a0d476f2a8458763830c050b0a95b383e7c` |
| Chrome 所加载的其他字节 | 浏览器正常请求中的 shader、JS 和 WASM 逐个比对服务端文件，记录在候选的 `actualLoaded`；Renderer 的 ready receipt 报告 WebGPU |

用 `npm ci` 重装固定归档，再对 `node_modules/@forgeax/engine/node_modules/@forgeax/modeling-kernel-wasm/dist/modeling_kernel.wasm` 运行 `shasum -a 256` 可复验本机安装身份。CI 摘要复测读取固定 CI Core 解包目录对应文件。两份来源的重编译差异尚未定位，SDK 启动与 Chrome 证明使用本机固定包的字节。此单无模型请求、AC 对等签收或游戏功能实现。
