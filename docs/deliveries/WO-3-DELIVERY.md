# DELIVERY — WO-3 · V16 视觉/阴影/简洁 UI + 自主运动/可推木箱/蓝石渲染

## 1. 基线身份与交付状态

- **工单编号**：`WO-3`
- **工作分支**：`wo/3-visual-motion`
- **基线 SHA (`BASELINE.sha` / `M_THIN`)**：`61ac8db5837feab5a7bebbbc1f89c6ac2dd6989f`
- **固定 ForgeaX SDK SHA-256**：`070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`（`0.0.0-dev.aca315b7e93a`）
- **历史增量参考源**：
  - V16：`d85256827169d3d94e91296aeed10276f79b841f`（14 部件人形、太阳实时阴影、`prairieTrees` 投影、`runtime/prairie-room-lighting.ts`、`tools/build/prairie-shader-programs.ts` + `preloadPrairieResources`、`#scene-settings` 折叠弹窗与 `#model-quick-settings` 紧凑布局）
  - `core-20261206-autonomous-move-r1`（自主运动、飞行空域与螺旋桨、可推动态刚体、跨刷新动态姿态持久化、模板展开器、蓝石/蓝玻璃材质渲染）
- **交付门禁要求**：`trackedClean=true`（以本提交上的 `node tools/build/verify-thin-chain-gate.ts` 退出码 `0` 实测为准）
- **合规核对**：
  - `realModelCalls: 0`（0 次真实/付费模型调用，全程受控协议回放）
  - 未修改 `server/mimi-sidecar/ledger.ts`
  - 未触碰 `main`、`integration`、其他 worktree、`127.0.0.1:29354`、`elsewhere-ue`、`elsewhere-voxel-holdout-sealed`、未执行 `npm install` 或 `git push`
  - 严格增量接线 `game.mjs` 与 `scene.mjs`，完整保留 WO-1 的 `createConstructionTurnController` 单一回合所有权、单次 `placeModelStructure`、`verifyCompiledStructureClearance`、v2 分段录制与 `terminate(...)` 清理铁律；模板展开器通过 `createStructureStreamParser({ allowTemplatePreview, expandTemplate: expandStructureTemplate })` 单源接入，零第二套流解析器。

---

## 2. 契约变更说明

- **契约申请单**：`docs/contract-requests/WO3-01-autonomous-motion-and-dynamic-props.md`
- **契约日志更新**：`src/contracts/CHANGELOG.md`（新增 `v1.80 · 2026-12-06`）
- **变更摘要**：
  - 新增 `src/contracts/autonomous-motion.ts`（`autonomous-motion@1`）与 `src/contracts/aircraft.ts`。
  - 向后兼容扩展 `src/contracts/command.ts`、`src/contracts/services/world.ts`、`src/contracts/services/stored-structures.ts`（补充可选 `title`/`mobility`/`massKg`/`motionIntent`、`DynamicPropsArchive`、`saveSettledDynamicProps`/`loadSettledDynamicProps`、飞机空域常量与放置上下文）。

---

## 3. 变更文件清单与 SHA-256

### 3.1 新增文件（23 个）
| 文件路径 | SHA-256 |
| --- | --- |
| `browser-acceptance.wo3-visual-motion.ts` | `2dd2f26445a217cbe6004b216e22f5f712af023db8e567e48ba9c0ee91a2cce8` |
| `docs/contract-requests/WO3-01-autonomous-motion-and-dynamic-props.md` | `3c42c59887831819f9271fbdefa91aca9a3bfbe308fa8a9658b6fc1991fe2400` |
| `game-autonomous-motion-color.vitest.test.ts` | `66740735ddb27a7ea06b91e49a3bbecfe2111ae2e7156e2ee6f3bbf2c166f4f9` |
| `runtime/aircraft-propeller.test.ts` | `a9880086a90b6ef6be551e9cb0c25fbf5592a38cd8723c796e85c66e7b95a81c` |
| `runtime/aircraft-propeller.ts` | `73b305da878ce078ecc4045cefe45c1820365cfb547b1c915e8936edbdc912c9` |
| `runtime/autonomous-motion-host.ts` | `e85bb7ce4f6fcd783ead777ed47f98cb64a63ee4093d65400fb36ca4a17b3f9d` |
| `runtime/autonomous-motion-rig.test.ts` | `631072adb7b5ab4c3a22a34d60247db9366b045ae7614407036a9b8b5ca83b83` |
| `runtime/autonomous-motion-rig.ts` | `edbb8f6f725a9d9ab6d7d08210f7238b76b7c0a47c0bf1b27f410b25ff391fae` |
| `runtime/dynamic-props-session.test.ts` | `3b2f3cf76901ff092c21854750c49ca66e5091eea2ccba4138eea7a143812056` |
| `runtime/dynamic-props-session.ts` | `94a48cac5736dc4ad9029acf4bbb0c5115221438b370abf35eb7d6637742755e` |
| `runtime/prairie-room-lighting.ts` | `8e5bda1486aa527d09268ad13af9aa434390418ced0388075c5435a9dc0a453f` |
| `runtime/pushable-prop.test.ts` | `0a68e91eb679e79bd99bc65ba359dad95023c1e12960836f8f789f1e72375701` |
| `runtime/pushable-prop.ts` | `f4d9e7165864d52247a2e7100973f5d080c77ef4d347d7ce2d20c16d7126854e` |
| `src/command/planner/structure-templates.ts` | `33ae9766c56849058c95080044faec3ae183162bd2e9bc59f13b60e90efd63ad` |
| `src/contracts/aircraft.ts` | `e6b1d16ebf801a967d4526aa5aec37f0af4f2b6066618c33d73aa6ef8ac58266` |
| `src/contracts/autonomous-motion.ts` | `5e9809046a9f11a0a11e552e198456985ac1feecdc06b8cf3b65e8d8f6e7efd5` |
| `src/kernel/stored-dynamic-props.test.ts` | `5889fa3f62e8488e6ae79b50b58ae7543b5f43b2ae644979ae30da14a27486d3` |
| `src/kernel/stored-dynamic-props.ts` | `139890432b43a775d8c508d9746577712039aa215bcdd01ae1f1c5134f4c440a` |
| `src/motion/autonomous-motion.test.ts` | `17d08894c1c0f2d7709a65c04f8ebc382fca66b8b80250c13a89b8fce74e44cd` |
| `src/motion/index.ts` | `9d98d46f58cc99dc65e3f90ebd9a6ae6e5e1342e110ede2b3c8579d5c88a0cab` |
| `src/motion/internal/engine.ts` | `b1d70aaa678ad1e24f655552b2bfde5ea7e5f36549f0d7e6f494f17e9320a6cc` |
| `tools/build/prairie-shader-programs.ts` | `5453fb20f43a5cd9bba431da0c4cbb085236b4b7b65a7cd1e1bf63bf400d8544` |

### 3.2 修改文件（24 个）
| 文件路径 | SHA-256 |
| --- | --- |
| `browser-acceptance.thin-chain.ts` | `edb665b34eb50407a806f0a8d15faa6d37662c65ef5204bcc9a547a478860c4c` |
| `game.css` | `0bba760847b6053848a6a64ae342c81be812443926fcd5c5171ba49f35e9d7b3` |
| `game.mjs` | `bcbbc843d0f3ec47190cb7c686c8c84d8f999409a11a7527929617517cdf9a04` |
| `game.ts` | `bc6c66844749ec22e55d80da9c04cd1fdd09e46245bd64811156a8cee60946ce` |
| `index.html` | `53be11163b191d526d5637890256ad1c740b71e03d56dcfe9f7146cf18555b92` |
| `scene.mjs` | `4879cbfd340d66cf39d47983f0b372ee30d0595e57658f3cb96c21695ed7105e` |
| `server/mimi-sidecar/codex.ts` | `16ee4ab6e5288bd7f81421764059712b849105d05456bfee2b2487f5ce6218b7` |
| `server/mimi-sidecar/output-format.ts` | `76ba849f15d96846707b0a4a5371d8b6aaeb14bb6a73e2fd13274a99d0fdd76c` |
| `src/command/planner/protocol.ts` | `09497fa0b32217ef353be012d3dfdef672d8dcc48b58b9f059d4c99091e747b1` |
| `src/command/planner/structure-candidate.ts` | `6f8c9943da4af7209558c6dfb828dfc61dc8d431b6c28392f7163a85f7e6bebb` |
| `src/command/planner/structure-stream.ts` | `69dba7312e4f8cd101aea38ea4e740f83d44a4ab3819caf545fe6046f99e818f` |
| `src/content/internal/grid-lgg.ts` | `4491c4e45de06fcfc7bb3163bdd25d7755069baff4955114d9e55b02342f8988` |
| `src/contracts/CHANGELOG.md` | `738d79923e79c765adf025aec806474016097fee6884627dc263030e7119737c` |
| `src/contracts/command.ts` | `d761d416c18a2aa1e7b484b78865260840b64e031b17bdaa5320dae9b9ae82ce` |
| `src/contracts/services/stored-structures.ts` | `c0847746d5b74edfb124293792a961607287ccb7451decdbbbad3fc068de6cb4` |
| `src/contracts/services/world.ts` | `9ac0e7eca8b969f46e15dfd71d9d885adadd660465bfe56b33cac8b33e998eab` |
| `src/kernel/index.ts` | `154d666a180dcfd15b4b7ea300a738d4b9df7d95c4634b6cd599ea1bd9c4708e` |
| `src/kernel/stored-structure-data.ts` | `19e316cb0426450e8adcb47f3b2453ce9d52a1f91ae8f9eea76275883645f4e3` |
| `src/kernel/structure-pose.ts` | `55f844a5a8a3e87b73694d9433ed9b822a74f4dfa0810cdfdd8d7f9d3023e4dc` |
| `src/store/internal/records.ts` | `802bc2dfe0140d9d8c6323ab5bd7d346f8ae65f0bf1abc66d8c3058382e6a9e7` |
| `src/store/internal/world-store.ts` | `44bd4bcab68bee62433648234670786dd8b541be7a940641aa6d2692ca4baa6c` |
| `src/world/internal/model-structure-placement.ts` | `7282bbca80ec3315865b5b9ec96521076f8408c81e8c66acdab5774735d7966e` |
| `src/world/internal/stored-structures.ts` | `858c8f50ae161aebef5310892433f310494653f24a8e9a69ba07900e66bd4802` |
| `tools/build/stage.ts` | `5161e747b65879d63ff7b6597c045476bb6235719c01e3d36095c5ffdcefc97d` |

---

## 4. 验证命令、实测结果与原始证据路径

1. **类型检查与边界扫描**：
   - `./node_modules/.bin/tsc --noEmit` → 退出码 `0`（0 错误）
   - `vitest run --config tools/build/vitest.config.ts` → 退出码 `0`（2 test files, 9/9 pass）
   - `npm run check:boundaries` → 退出码 `0`（`TypeScript module boundaries, manifests, and annotated paths passed`）
2. **正式 5 关薄链门禁（无 `--allow-dirty`，强制 `trackedClean=true`）**：
   - `node tools/build/verify-thin-chain-gate.ts` → 原始读回 `.runtime-cache/thin-chain-gate-out/readback.json`
3. **WO-3 同候选普通 Chrome WebGPU 专项实测（0 真实模型调用，受控协议回放）**：
   - 命令：`node browser-acceptance.wo3-visual-motion.ts <STAGE> .runtime-cache/wo-3-visual-motion-evidence`
   - 原始读回：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-3-visual-motion/.runtime-cache/wo-3-visual-motion-evidence/readback.json`
   - 关键实测数值（Chrome `158.0.8127.108`，`pageErrors: []`）：
     - 首屏：14 部件人形 (`humanoidPartCount=14`)、`DirectionalLight` 太阳实时阴影 (`castShadow=true`, `shadowDistance=72`, `cascadeCount=3`, `mapSize=2048`)、`#scene-settings` 默认折叠 (`settingsCollapsedByDefault=true`)、`#model-quick-settings` 可见；
     - 蓝石拱门：蓝色像素 `1720` 点（`meanRgb=[61, 94, 142]`）、玩家走穿 `9.787 m`、刷新保留；非法材质 `"blue"` 严拒 `0` 写入；
     - 小马（`pony-v2`）：自主行走 `3.244 m`（> 0.5 m）、4 条腿关节活动（`partCount=4`, `distinctLegGaitPhases=18`）、原生刚体；
     - 飞机（`aircraft-v1`）与低飞鸟（`bird-v1`）：飞机盘旋 `10.966 m` + 螺旋桨持续旋转（`distinctPropellerRotations=10`）+ 刚体；飞鸟盘旋 `5.588 m` + 双翼活动（`partCount=2`, `distinctWingFlapPhases=6`）+ 刚体；
     - 可推木箱：推进位移 `2.75 m`、撞挡墙不穿（`stoppedByWallNoClip=true`）、刷新姿态保持（`reloadPoseDeltaMeters=0.0001 m`）；
     - 静态负例：全程静止（`staticNegativeControlStationary=true`）；
     - 双非空槽同名对象切换（`prairie@1/default` ↔ `combat-arena@1/A`）：零串档泄漏（Slot B `autonomousActors=0`, `pushableProps=0`，切回 Slot A 完整恢复）；
     - 水体回归：`sources=1`, `surfaces=2`, `totalUnits=162`, `transferredUnits=6`，涉水与水流正常。
   - 原始截图与 ≥ 5 s 录屏证据目录：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-3-visual-motion/.runtime-cache/wo-3-visual-motion-evidence/`
     - `01-first-screen-ui-shadow.png` / `01-first-screen-canvas.png`
     - `02-blue-arch.png`
     - `03-pony-walking.png`
     - `04-aircraft-bird.png`
     - `05-pushable-pushed.png` / `06-pushable-reloaded.png`
     - `07-water-regression.png`
     - `wo3-dynamic-demo.webm`

---

## 5. 诚实未测项披露

1. **真实/付费模型调用 (`realModelCalls: 0`)**：按 WO-3 工单与薄链标准要求，本单严格执行 0 次真实 Codex/付费模型调用，所有模型指令与结构输出均通过受控协议回放验证；真实模型联调待合流 `M_RC1` 后经业主特批进行。
2. **WO-2 驿站楼梯 / WO-4 常驻 Codex 与双标签锁 / WO-5 十分钟真 8 通道导出**：不属于 WO-3 工单范围，待相应工单合流后在统一候选复跑。
