# 驿站上楼与水帘独立复验

固定候选 `af24f4893aaa63a8ad4242e80e65f49b703e836d`，从 `69df583ef5544c8be23b63b0699726468f08003c` 采纳 Gemini 两份交付的 17 个文件后冻结，当前为隔离提交。Chrome 158.0.8127.108，固定 SDK SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。定向 Node 实跑 45/46，边界检查通过，正式构建有 3 个 TS2345。干净源码的诊断 stage manifest 与候选 SHA 一致，绕过失败的 tsc 仅用于定位浏览器现象。付费调用 0；试玩 29354 HTTP 200，候选未上线。

| 用例 | 结论 | 原始结果与条件 |
| --- | --- | --- |
| CP-04-TSC | 失败 | [构建](build.log)。窗口断言 helper 的非空材质类型与可为 null 的真实 fillBox 类型不相容。 |
| CP-04-OLD | 通过，合成几何 | [Rapier 对照](targeted.log)。固定控制器实际复现旧首级卡住，旧模型经新修复后能上楼。 |
| CP-04-VALID | 失败 | [Rapier 正例](targeted.log)。作者声称可通行版本按所给路线仍停在 0.2601 m，目标 2.70～2.82 m。路线或几何仍需进一步区分。 |
| CP-04-UI | 失败 | [Chrome 脚本](inn-browser-valid.log)。原测试等待被 pending CSS 隐藏的输出十秒，未取得普通浏览器上楼与刷新签收证据。 |
| CP-06-FLOW | 通过，真实 WebGPU + 合成模型 | [原始 JSON](water-browser-observer/readback.json)。同构筑物同机位，三张活动帧上部水帘像素 2267/2268/2267，活动帧间变化像素 2567；停水上部 0，池面 2719。 [流动](water-browser-observer/02b-waterfall-steady-t1s.png) · [停水](water-browser-observer/04a-stopped-settled-t0.png)。 |
| CP-06-WADE-UNDO | 通过，真实 WebGPU + 合成模型 | 同一 JSON，干地约 5.00 m/s，涉水 4.80 m/s（56 个样本），刷新、停止、撤销及撤销后重开通过，无页面异常。 |
| CP-06-REPRO | 失败，交付脚本 | [原交付运行](water-browser-clean.log) 读取老字段 `entries/entityRef`，导致真实提交被错判为 0。[独立观察脚本](observer-only.ts.txt)只按契约改读 `events/ref`，未修改游戏字节或放宽断言。 |
| CP-04/06-CODEX | 阻塞 | A6 可信账户对账及持久预算门禁仍未签收。真实游戏模型调用 0。恢复后一次小请求核对 Sol/中/Fast 路由，剩余两次分别走正常驿站和瀑布入口。配置或账本有偏差、请求失败立即停止实测并留证。两项均通过后才能更新试玩。 |

补验 CP-04-UI：独立观察脚本移除对隐藏文本的等待和 Esc 操作，保留普通聊天提交并实际等待建成，然后执行作者原 WASD。相对开始脚高度只升 0.201 m，目标 2.65～2.90 m。 [轨迹](inn-browser-observer/trajectory.json) · [断言日志](inn-browser-observer.log)。

## Gemini 返工调度

- 驿站 CP-04 首次退回，隔离根 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261205-inn-stairs-r1`。已归档 SDK 构建、定向测试、普通入口轨迹和继续执行条件。
- 水帘 CP-06 下一轮只退回观察脚本，隔离根 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261205-water-flux-r2`。保留水帘、池面、水量、真实 WebGPU 回归证据和全部阈值。
- 两份 QA 退回指令已落盘。Gemini 原生窗口目前会被别的会话或搜索窗占用。空闲后曾再次通过正式安装路径连接，仍返回 CUA 超时、窗口不可用或不可达控件。两目录均无新 Task 接单和 STARTED 证据，未计入返工执行轮次。恢复条件是原生窗口可以验证 Neon、Task、工作目录和发送按钮并读取独立接单回执。游戏真实模型与发布单独受 A6 及候选验收约束。

## 21:36–21:58 派发恢复与 A6 对账材料

- 原 Gemini 主窗口快捷键确实恢复 New Chat，曾验证驿站工单标记、Task、Neon、项目目录同时显示。点击提交时原生控制超时。此后恢复窗口没有新会话或目录回执，不能判接单。
- 重新核对实机 Gemini 1.153.4.1690 的进程身份，观察到 PID 已更替。新进程出现其他任务的原生保存框，留给原操作者处理；随后 Finder 从已安装程序项激活 Gemini 成功。新建空 Task、填驿站草稿成功，绑定菜单期间主窗再次跳回其他会话并显示新的下载输出，未误发。控制链故障跟共享窗抢占同时发生，主线程有 SwiftUI 布局样本，未证实单一根因。
- A6 已请求用户提供同一 Codex 账号官方用量面板覆盖 2026-12-04（北京时间）的脱敏截图或官方导出，保留日期范围、时区、产品用量和单位；若官方提供逐笔回执，加时间戳和请求 ID。按日汇总只作账户总量旁证，18 笔保持待对账。账户材料不能替代 A6 两条拒绝反例及普通入口的持久预算实现。

## 22:04–22:23 Gemini 接单确认

- 驿站 `ELSEWHERE-1205-INN-STAIRS-QA-R1` 在独立 Gemini Task 中显示执行中。本地 `core-20261205-inn-stairs-r1/STARTED.md` 于 22:04:31 写入，确认同一完整 `SOURCE_SHA` 和工单范围。22:21 已观察到楼梯生产代码、定向测试和浏览器脚本改动，等待交付清单后冻结验收候选。
- 水帘 `ELSEWHERE-1205-WATER-QA-R2` 已通过独立 Gemini Task 发送。发送前核对 Neon、Task、授权项目目录与提示词中的隔离写入目录，发送后新会话标题显示工单号，出现 `Stop response`。同一时刻驿站仍显示 `In progress`。本地 `core-20261205-water-flux-r2/STARTED.md` 于 22:23:28 写入，确认同一完整 `SOURCE_SHA`、已读退回证据和本单写入范围。

## 22:28 水帘 R2 独立复验

- 已收 `DELIVERY.md`。只采用修复观察层的原交付脚本，核对 SHA-256 `a2409cdf734f99e8db3ce0f0a03e0296972a64fa83485e6e3b19e765d36d6dab`。`events/ref` 与明确拒绝非 `ok` 分支符合实际契约，原阈值和单次提交断言保留，游戏产物仍为同一 `af24f48`，隔离 Chrome 禁止抢占前台。
- `CP-06-REPRO` 由失败转为通过（合成模型、真实 Chrome 158.0.8127.108 WebGPU）。原脚本退出 0，单次提交，三张活动帧上部水帘像素 2269/2267/2267，活动帧间变化像素 2586；停水上部 0，池面 2719。干路 5.000 m/s，涉水 4.801 m/s（44 个样本），刷新、停止、两次撤销及撤销后刷新皆通过。零页面错误，真实 Codex 调用 0。 [原始读回](water-r2-independent/readback.json) · [水帘帧](water-r2-independent/02b-waterfall-steady-t1s.png) · [停水帧](water-r2-independent/04a-stopped-settled-t0.png)

## 22:31 驿站 R1 中途预检

- 从本地已写入的五个驿站文件和水帘观察脚本冻结隔离检查点 `89e8a8a7ab8affe54026ca1bdcde2b989a586bc0`。Gemini 会话仍显示 `In progress`，计划停在写测试文件，本地尚无 `DELIVERY.md`。检查点属于未完工草稿。
- 目标预检水体断言 6 个通过。三个楼梯测试文件加载阶段失败，引用了尚未落盘的 `validStraightStairLoftFixture`、`unrepairableCrampedStairTowerFixture`。与开发原目录的 fixtures 文件比对相同，缺项非拷贝问题。等待完整交付后补验，不按草稿计入返工失败轮次。 [检查点源文件摘要](inn-r1-checkpoint/input-sha256.txt) · [原始 TAP](inn-r1-checkpoint/targeted.log)

## 22:36–22:43 两份完整交付独立复验

固定综合候选 `5cc54507459f7e1822440171741a62612661829b`。驿站六个文件、水帘一个文件，其他产品文件与 `af24f48` 同；已读回两份 `DELIVERY.md`。正式 `npm run build`、独立边界检查通过，SDK SHA-256 与固定版本一致；Chrome 暂存清单 `trackedClean: true`。预检的缺失导出在完整交付中已补齐。 [构建](inn-r1-delivery/build.log) · [边界](inn-r1-delivery/boundaries.log) · [产物清单](inn-r1-delivery/stage-manifest.json)

| 用例 | 判定 | 独立证据 |
| --- | --- | --- |
| CP-04-TSC / 物理 | 通过 | 30/30 定向，固定 SDK Rapier 正常 WASD：旧驿站修复、authored 两层驿站和非同构直跑阁楼落脚通过；不可修复楼梯拒绝发生，窗洞及普通开放建造通过。[TAP](inn-r1-delivery/targeted.log) |
| CP-04-UI 上楼、刷新 | 通过，合成模型 | Chrome valid / repaired-old 均从普通入口提交，逐段 WASD，鞋底 2.7509 m、净升 2.7009 m。楼层重新加载后仍存在，零页面错误。[valid](inn-r1-delivery/chrome-valid/readback.json) · [旧模型修复](inn-r1-delivery/chrome-repaired-old/readback.json) |
| CP-04-VIEW 二楼画面 | 失败 | 两种驿站上楼截图大面积黑区和贴近表面遮挡角色、难以辨认楼面。额外复验二楼停留 450 ms 与普通拖动后仍存在。根因由 Gemini 复查。[停留](inn-r1-delivery/camera-diagnostic/04-upper-deck-settled.png) · [拖动后](inn-r1-delivery/camera-diagnostic/05-upper-deck-after-ordinary-drag.png) |
| CP-04 施工可见证据 | 部分完成 | 普通 UI 收令和建成清晰，按自然流程未按 Esc。交付录到的两条都是边界消息，粗框与中间施工画面仍缺本轮证据。 |
| CP-06 水帘正常入口回归 | 通过，合成模型 | 同一候选真实 WebGPU，三帧水帘 2267/2268/2267、上部变化像素 2536，停水上部 0、池水 2719，单次提交；涉水、停水、存档、撤销均通过，零页面错误。[原始读回](inn-r1-delivery/chrome-water/readback.json) |
| `npm test` 全仓 | 失败 | Node 638 项 635 通过、2 失败、1 跳过，后续 Vitest 未到。`game-construction-resumable` 的旧楼梯断言在隔离 `af24f48` 重现；合成 watchdog 在全仓并发时超时，独立同候选复验通过，无真实调用。[全仓](inn-r1-delivery/npm-test.log) · [基线](inn-r1-delivery/inn-baseline.log) · [独立 watchdog](inn-r1-delivery/watchdog-isolated.log) |
| CP-04/06 真实 Codex 与发布 | 阻塞 | 当前候选未包含已签收的 A6 持久预算实现。A6 R3 有两条可令未经授权记录把历史 18 笔清零的反例，账户材料待提供。真实游戏调用 0，现有 29354 HTTP 200，候选未上线。 |

驿站第二轮目录 `core-20261205-inn-stairs-r2` 已冻结与落盘，保全源码和可复现截图。内容为二楼画面、旧楼梯 test 门禁和可见中间施工证据。水帘保留当前实现及门槛。

- Vitest 从同一候选单独完成，2/2 文件、2/2 用例通过。首次全量失败仍按原退出码保留。[Vitest](inn-r1-delivery/vitest-separate.log)
- R2 派发恢复在 22:42–22:47 再次遇到原生控制读取超时。从 Finder 确认已打开 `/Applications/Gemini.app`，应用路径与 `com.google.GeminiMacOS` 均无法收到可操作窗口。取样显示 Gemini 1.153.4.1690 的当前进程主线程处于 AppKit 等待事件，不能将这次超时归为前次 SwiftUI 高 CPU。22:47 第二轮目录尚无 `STARTED.md` 或 `DELIVERY.md`，状态为待派发。首轮两单的 Gemini 接单与落地已独立核验。恢复条件为 CUA 重新读到活跃 Gemini 窗口并在 Neon Task 完成目录、工单和提交回执闭环。
- 试玩 29354 仍由原本的 Node 监听并返回 HTTP 200，正式 `integration` 保持 `50908761097667186537172501e3e4e24979709c`，`main` 保持 `ffdb8baebf3a43dc194c32292600eba5ab9df6bc`，无远端、推送或正式合流。本轮两个隔离候选和证据均保留。

## 下一轮续验

- 正常建造与安全撤销在固定 V16 上实际补验。隐藏内置浏览器以普通入口造屋、加层、走到二楼、安全拒绝撤销、出门撤销和刷新全部通过，未占用前台。另核实 V16 程序化小屋在楼梯末端也可出现贴墙视角。 [C1 J5/J6 实测](../../../../docs/reports/QA-C1-V16-continuation-2026-12-05.md)
- 独立核实当前模型驿站仅出现在 `structures`，而 `scene.mjs:931–945` 的短距室内镜头与室内灯只从 `houses` 判断。驿站取不到这段补光，二楼近景遮挡仍需结合扫掠命中证明。已追加至驿站 R2 本地输入。以 905×504 画布裁区测得 valid 驿站一楼近黑像素 20.652%、二楼 36.527%、停留后二楼 36.528%、正常拖动后 30.943%。非同一生成路径的程序化小屋作为对照。
- 原生 Gemini 可访问性入口通过应用路径、Dock 和应用标识检查均超时。同期隐藏内置浏览器已实际可操作，不能推定全桌面停止或 Gemini 任务终止。未读取凭证、重启应用或更换开发方式。R2 本地仍无接单或交付文件。

- 当前固定候选另行复验了三个真实的非模型场景入口，竞技场、试驾场与防洪街区都因同一安全出生条件退回草原，庭院 A 档正常。机关档默认安全脚本运行，注入越界时明确隔离，再应用安全脚本恢复。已向后续独立工单固化普通入口、出生高度与落地几何证据。 [场景复验与复修判据](QA-LEVEL-ENTRY-5cc5450.md)

## 阻塞交接

- 驿站第二轮已冻结并保留完整输入，多轮原生窗口控制均超时，目录一直没有 `STARTED.md` 或 `DELIVERY.md`。Gemini 进程仍在，状态读取超时不代表 Gemini 进程退出或任何其他任务终止。继续开发需要恢复 Gemini 的可操作主窗口。恢复时从未发送的独立 Neon Task 重新开始，完成目录、提交回执和实际写入三项确认。
- 隔离 QA 候选仍是 `5cc54507459f7e1822440171741a62612661829b`。该候选无已签收的持久用量账本，最后 A6 R3 反例和账户对账缺口无新交付。真实验收需先确认 A6 拒绝反例及真实账户对账，再做一次默认档位的小请求和两条普通玩家旅程。所有独立验收证据保留，当前试玩 HTTP 200，未发布新候选。
