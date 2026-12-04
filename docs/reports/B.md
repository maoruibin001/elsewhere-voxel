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

## v0.5 架构与性能门禁

2026-12-02 · 工具链提交 `d257f40ce0cb6edadbb0a3147d5b50da144ff932`，C 内核接线提交 `87ece66894f22795bef1bafe5e157618109ca6a5`。

- `npm run check:boundaries` 解析 TypeScript AST，并用项目 tsconfig 解析路径。检查本地静态导入、类型导入、再导出、动态导入和模块扩展声明。校验模块唯一的 `ModuleDef` 导出、目录标识和分配总表中的能力 ID。标记确定性的模块检查墙钟、全局计时器、非播种随机调用和 `for…in`。标记 `@hot` 的文件或 JSDoc 范围检查常见分配语法。单行例外用 `// @hot-allow 原因`，只覆盖该行或下一行。
- `npm run new:module <id>` 只写新模块的入口、私有安装桩、类型和测试文件；目录已存在时先失败。测试确认脚手架没有改变契约文件。各场景导出 `scenario: PerfScenario`，通过 Playwright 的 `page` 操作真实 Chrome，返回逐次样本。默认 `npm run perf` 要求预算与场景文件一一对应，逐条应用最小样本数、百分位、均值或 FPS 阈值，任何缺失或超线都返回非零。JSON 报告记录候选、Chrome/GPU、原始样本和每条判据。
- `runtime/bootstrap.ts` 接入 C 的 `bootstrap([...])`，ForgeaX 更新登记在 `physics` 阶段，空场景探针在 `record` 阶段读取实际 tick。删除 B 的 `onFixedUpdate` 包装。待合流后，B-empty 会验证真实内核安装的模块 ID 及顺序和连续 300 个 tick。

| 检查 | 实际结果 |
|---|---|
| 新工具回归 | 8 项通过，覆盖正常边界、类型和路径别名跨界、非确定性与热路径文本误匹配、脚手架原地拒绝覆盖、零样本与超线 |
| 实机性能 runner 诊断 | 以 C 的草案预算 `4fb35b7` 在隔离目录执行 `npm run perf -- --only B-empty`。Chrome 158.0.8127.89 headless，240 帧，60.003 FPS，p95 16.7 ms，p99 16.8 ms。使用内核接线前的工具提交，证明采样到预算判定链路 |
| 缺场景反例 | 使用同一个草案预算运行默认全量时，C 场景尚未同时装入，命令实测返回 1，并写出缺场景的报告 |
| 当前分支正式门禁 | 旧 `src/capture/index.ts`、旧 `src/engine/index.ts` 与 capture 对 engine 的跨模块导入触发静态检查。C 的内核和预算、I 的 capture 模块迁移与 H 的场景需同批到位，再对冻结联合候选跑 strict 构建与全量真实 Chrome 门禁 |

[真实 Chrome 原始样本](../../runtime/evidence/w0/v05-perf-diagnostic.json) · [缺场景失败报告](../../runtime/evidence/w0/v05-perf-missing-scenario.json)

## 同源模型规划挂载

以 `9693256` 为基线。固定 SDK 的 `npm run dev`、`npm run build` stage 和其 `serve.mjs` 继续绑定 `127.0.0.1`。B 只在同一 HTTP 进程挂载两个固定端点。

- `POST /api/model-plan` 要求实际监听端口的 loopback Host 和精确同源 Origin。`GET /api/model-plan/status` 允许同源查询省略 Origin。两个端点拒绝跨站 Fetch Metadata 和错误的 HTTP 方法；响应禁止缓存。
- E2 的固定入口为 `server/mimi-sidecar/handler.ts`，导出 `createModelPlanHandler`，每次 server 启动只创建一个实例。存在入口时单独编成 Node ESM `.server/model-plan.mjs`。缺少入口或加载失败时，HTTP 503 返回 `MODEL_PLAN_UNAVAILABLE`。配置、请求体与模型调用由 E2 负责。
- 浏览器 esbuild 输入图拒绝 `server/` 源文件，静态服务器按实际文件路径拒绝 `.server/`、`serve.mjs` 和挂载配置。候选清单用 `serverDigests` 单列私有产物身份，Browser JS 摘要保留在 `jsDigests`。现有根页面和固定 SDK 无改动。

严格 TypeScript 构建通过。测试套件通过 34 项 Node 测试、3 项 Vitest 测试和模块边界检查。实际生成的 SDK stage 中，根路径返回 200，缺 transport 时查询状态与同源提交均返回结构化 503，异源提交返回 403，静态访问 server 入口返回 404。4 项本地 HTTP 定向测试还覆盖错误 Host/方法、共享 transport 实例、静态符号链接拒绝和异常信息清理。实测模型调用为 0。E2 真实 bundle 采用以及 H 的普通页面入口需联合候选复验。

## 空场景的无头与有头 Chrome 对照

2026-12-03 · `npm run perf` 继续默认无头。显式传 `--headed` 时使用实际桌面窗口。两种模式运行同一场景脚本、同一预算和同一原始样本统计，报告记录 `browser.headless`。可加 `--only B-empty` 仅执行该场景的全部预算，报告标为诊断范围。

| 冻结 stage | Chrome 模式 | 样本 | FPS | 帧时 p95 / p99 |
|---|---|---:|---:|---:|
| `a574399` | 有头 | 240 | 119.994 | 9.9 / 10.3 ms |
| `a574399` | 无头，全量 | 240 | 60.003 | 16.7 / 16.8 ms |
| `b774ea8` | 有头 | 240 | 119.504 | 10.0 / 10.3 ms |
| `b774ea8` | 无头，全量 | 240 | 59.017 | 16.7 / 16.8 ms |
| `b774ea8` | 无头，独立 | 240 | 59.506 | 16.7 / 16.8 ms |

有头对照用同一 Chrome 158.0.8127.108 和 Apple M2 Pro，同一 GPU 窗口内顺序执行，每个 stage 只运行一次。两组都通过 FPS ≥60、p95 ≤20 ms 和 p99 ≤33 ms，原始间隔均未超过 20 ms。H 的两份无头失败分别在第 44 和 91 个间隔读到 83.4 和 49.9 ms，仍按原预算判失败。原始样本显示延迟集中于个别拍，当前证据未定位到造成掉拍的 Chrome、GPU 或宿主线程环节。

两份 stage 的运行时 JS、SDK 和 npm lock 摘要一致。Shader JSON 的差异集中于 `ray-screen-probe-atlas.wgsl` 的绝对安装路径及由其派生的 program 键和 hash。对改名 program 单独比较后，内部只有 `engine.identifier` 的路径不同。对齐这些标识后，整份 shader JSON 深比较一致。shader 内容差异因此已排除。

[旧候选有头原始样本](../../runtime/evidence/w0/frame-pacing/a574399-headed.json) · [失败候选有头原始样本](../../runtime/evidence/w0/frame-pacing/b774ea8-headed.json)
