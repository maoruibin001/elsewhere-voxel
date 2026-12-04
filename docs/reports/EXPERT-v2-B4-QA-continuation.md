# B4 · 原版规格独立抽查续轮

2026-12-05。独立复核九项。**五项具备可复现的源码差异，一项可签其输入子规格，三项须限定部署或补资产证据。** 本报告签核固定源码摘录及差异，提出 B3 用例可签范围。九项产品对等状态仍待普通入口用例和证据。原版、浏览器、真实模型和封存留出题集均未运行或读取。

## 固定对象与抽查法

- U 为 `/Users/maoruibin/extensions/github/elsewhere-ue` 的 `537c21ccd68c38a714bd0c253504612e204e5a9d`。R 为 `/Users/maoruibin/extensions/github/elsewhere-ue-pr-69` 的 `1750eb9f367fd1536390d43899c444d0eb1bb671`。V 为 H 中的 `d85256827169d3d94e91296aeed10276f79b841f`。产品差异用 U 与 V 核对。R 用于核定工程参考边界。
- 指定项为 FX-05、WB-08、WB-09、BL-07、WB-07。额外四项从 [B2 续稿](EXPERT-v2-B2-source-spec-next.md) 与 [初稿](EXPERT-v2-B-source-spec-inventory.md) 的新增规格中抽，避开 [此前的九项](EXPERT-v2-B4-QA-spot-check.md) 和本轮指定项。预先限定高风险池为 AI-03、BE-05、BL-06、FX-02、PH-04、QS-05、RL-03、TX-03，覆盖非授权写入、脚本故障隔离、物理阻挡、状态恢复。将 `U完整SHA + "/" + R完整SHA + "/" + 能力ID` 以 UTF-8 计算 SHA-256，取字典序前四名。FX-02 `03c578682d73`、TX-03 `05d412bf5b17`、BE-05 `09e95dbb29ac`、AI-03 `1edd6e29f76a`。
- 引用格式为固定对象中的路径和行号。LC/ 展开为 `ue/Plugins/LevelControlRuntime/Source/LevelControlRuntime/Private/`。复核命令为 `git -C "$repo" show "$sha:$path" | nl -ba`。见文末 Git 对象读回。

## 九项结论与建议签收范围

| 能力 | 固定源码可核事实 | 分类及建议签收范围 |
|---|---|---|
| FX-05 | U 的六个内置预设为 morning、noon、golden-hour、dusk、night、overcast。除了时间和太阳强度，表内还有色温、雾密与云量。预览和提交分开，提交须匹配活动预览及当前版本，预览可取消。V 的独立预设列表恰有 daylight、golden-hour、night、dense-fog、capture-neutral 五种。U `LC/LCEnvironment.cpp:83–104`、`LC/LCEnvironmentTx.cpp:48–80,119–135`，V `src/render/internal/environment-render.ts:17–39`。 | **确定差异，内置选项集合不同。** 可签原版六档和预览事务的源码规格。B3 从正常界面逐一验证六档可选、独立参数、同机位效果、取消零写、提交存档和撤销。若允许追加采集中性光，保留独立的扩展口径。 |
| WB-08 | U 普通 Web 录实际 Canvas，申请 20 fps、VP8 和 8,000,000 bps，关 stage overlays 并在停止时恢复，停止轨道并下载 WebM。另一个接口下载结构化世界动作日志，时间四舍五入到毫秒，有 player/world 来源。V 普通录制请求 30 fps，优先 VP9，失败可选择 VP8。若真实 Canvas 录制没有足够字节，则可交由回退合成录像及日志。R 的录制脚本走自动化逐帧截图与 MP4 编码。U `kernel/web/app.js:399–425`、`kernel/src/server.mjs:197–199`、`kernel/src/kernel/actionlog.mjs:7–24`，V `game.mjs:3800–3843`、`src/levels/web/internal/web-sandbox.ts:339–363`，R `scripts/record_wonderland.mjs:12–45`。 | **确定差异，普通录制参数与回退分支不同。** 20 fps 和码率是请求值，实测值另验。建议单签玩家实际画面无 HUD、录后恢复、实际可播帧、真实时长及事件归属，再签旧规格兼容配置。动作日志没有显示完整重放输入保证。确定性重放和 720p30 八通道分别验收。 |
| WB-09 | U 独立 Web `/api/say` 无注入时送 MIMI inbox，原生草原代理也转发 inbox。无绑定提示连接助手，输入空、超过 12,000 或队列达 16 时拒，超时另有回执。注入 legacy handler 后才有本地快道、flood-town 排除快道及 `0.08` 倍模型等待，随后恢复 1 倍。V 走 `/api/model-plan`，真实规划分支显式维持世界运行。U `kernel/src/server.mjs:211–225`、`kernel/src/prairie-service.mjs:60–63`、`kernel/src/mimi-inbox.mjs:6,18–31`、`kernel/tools/legacy-model/say.mjs:77–98,101–113,140–151,219–224`，V `game.mjs:1673–1680,1781–1785`、`src/command/planner/client.ts:181–187`。 | **部署边界。** 可以签两种服务器路径的源码分支，默认 inbox 没有这条 legacy handler 执行链。只有确实启用注入模式作为产品口径时，0.08 倍与 V 的行为差异才能作为该入口的对照结论。B3 将默认普通入口的断连、排队、超时与注入路径的时钟、场景切换及复原分列。 |
| BL-07 | U 的 `mimi.catalog` 可搜素材和配方，原生放置预编译 mesh、贴图和部件。库 HEAD 必须等于固定 gitlink。原件修改拒过期 source_ref。新动态装配要求 motion 与 motion_region 成对。已有对象另由 `mimi.behavior` 绑定和控制。U `tools/lc/prairie.py:53–85,122–153,357–359,404–432`、`kernel/src/assets/library.mjs:8–31`、`kernel/src/assets/native-assembly.mjs:39–48,53–102`。 | **资产证据缺失。** 可签固定库版本检查、装配编译和新旧对象动作路径。当前 Git 树只有素材 gitlink，喷泉的库 ID、部件数、贴图、身体与挂点无法从这些 blob 签收。B3 应用实际固定库搜索、放置、绑定动作并恢复同一原 ID。硬编码喷泉或浏览器同名模型只可用于辅助诊断。 |
| WB-07 | U Web 资产面板支持搜索、定位、放置、改色、上移、拆件、装回。上移 0.5 m，局部单位按资产比例换算。拆件得独立实例，装回检查拆件 token 和现有世界连接。所有这些场景的保存／恢复走同一个按场景 key 的存档路径，写入版本和固定库 commit。SDK 实例校验仅在档中有库素材时执行。U `kernel/web/library-editor.js:45–52,81–103`、`kernel/src/assets/editor.mjs:36–68,75–94`、`kernel/src/server.mjs:226–233`、`kernel/src/assets/world-save.mjs:7–34`。 | **资产证据缺失，修订 B2 的保存口径。** 可签同一格式下有／无库实例两种分支。源代码证明拆装使用事务和 token，实际喷泉或某部件匹配仍依赖固定库。正常 UI 拆后存、切场景、回档、装回，加旧 token 和仍有连接两个负例。 |
| FX-02 | U 原生草原水场以米为单位，半径 1–100、深度 0.05–15、传播速度 0.05–50，缺地面拒绝。四邻传播要求地面、半径内且地面严格低于水位。V 常规模型水提案深度 0.05–2、进水速度 0.1–3，允许字段没有半径。R 有局部波面离散和流动传输。U `LC/LCPrairieField.cpp:87–104,234–265,378–402`，V `src/command/planner/water-candidate.ts:30–48`，R `scripts/wonderland_water.mjs:2–15,79–114`。 | **确定差异，原生水场与体素提案支持的深度和可配置项不同。** 传播速度与进水速度的物理意义分别验证。可签原版边界和体素提案输入边界。B3 用 3 m 深与指定半径，实测正常入口如何接受、拒绝或澄清，另查跨障碍、删源与撤销。 |
| TX-03 | U 保存命名检查点固定在当前版本。名称由 `LCValidId` 验，首字母 a–z，最多 128，不允许空格、尾连字符和连续连字符。恢复解析实体、环境、语义，几何碰角色时拒，并记录自动前像。V 普通检查点表单调用保存，存储校验允许任意去首尾空白后 1–40 字符。U `LC/LCTypes.cpp:63–68`、`LC/LCSnapshot.cpp:60–98,134–145`、`LC/LCStore.cpp:345–372`，V `game.mjs:2396–2437`、`src/store/internal/world-store.ts:24–29`。 | **确定差异，名称接受集合不同。** B3 可用“测试 档”与 41 个小写字母双向验证。正向保存、改造、恢复、撤销恢复的实体 ID 和版本分别留证。是否恢复全部物理伴随状态需要另验。 |
| BE-05 | U 的 QuickJS 路径单批至多 32，代码长度 8192，返回同时受 16384 字符和字节限制，memory 4096 字节。每条异常单独返回，UE 标记 fault、停止该碰撞体 drive，再处理同批其他项。V 现有 script-rule 为声明式解释器，默认每步 64 操作，按规则标 fault 并将该 actor 速度归零。U `kernel/src/ue-behavior.mjs:2–32,439–443,484–503`、`LC/LCBehavior.cpp:962–995`，V `src/behavior/internal/runtime.ts:58–65,329–337`。 | **确定差异，原版脚本输入契约和资源尺度与声明式执行路径不同。** 独立签规则故障隔离行为时用同场一好一坏、持续驱动和零非法变换。另列支持脚本语言、内存预算、输出字段和资源耗尽要求。声明式隔离通过只可签隔离子项。 |
| AI-03 | U 支持 PNG/JPEG/静态 WebP，最多 4、源图 20 MiB 和 4,000 万像素，最长边归一化 2048，重编码去元数据且目标每图 1 MiB，客户端等待图片处理和模型能力校验。只发图采用分析提示语。V 的普通客户端也验源图格式与上限，worker 重编码 PNG/JPEG，最长边 2048 和 1 MiB。U `tools/lc/images.py:18–25,82–146,170–187`、`tools/lc/desktop.py:680–700`，V `src/ui/chat/internal/reference-image-source.ts:1–14,85–99`、`src/ui/chat/internal/reference-image-worker.ts:4–34`、`src/command/planner/reference-images.ts:1–12`。 | **输入子规格一致。** 建议只签源码级输入上限、静态格式、传输归一化。正常拖放、粘贴、原顺序、动画拒绝和真实模型支持依赖运行。单图分析须以世界 hash 不变证实零写，再用下一回合明确要求建造来验授权边界。 |

## Git 对象读回

| 对象 | Git blob 或 gitlink |
|---|---|
| U `kernel/web/app.js` | `541ec5eb2240dd3a395864ee1346367c071c97a2` |
| U `tools/lc/images.py` | `0bbe94e8ac691fef0cef47595b318bee6da55580` |
| U `kernel/src/ue-behavior.mjs` | `6d6b8161c65c36ccac0098f3baf8b1b2a6378a97` |
| U 与 R `elsewhere-assets` gitlink | `1ca9e3b0d73597cbd375237a03bd193a404c3a35` |
| R `scripts/record_wonderland.mjs` | `994089452196acd13ba95192ec1ab617b92d1fbb` |
| R `scripts/wonderland_water.mjs` | `5c9831e8f120b10fa76e26d2557f94c8d8baa344` |
| V `game.mjs` | `968cccd84debe148b4ca58cc875f1dda80dbb621` |
| V `src/render/internal/environment-render.ts` | `36a5918565dbbe4d15f800d4516cd25c0e39be80` |
| V `src/command/planner/water-candidate.ts` | `358146a06e2240a523f675ba3b0885aeaf76e146` |

本轮完成 B4 的九项源码复核。B3 对应普通入口可执行用例及原版私库运行证据仍待交付，B4 正式合流门禁保留。
