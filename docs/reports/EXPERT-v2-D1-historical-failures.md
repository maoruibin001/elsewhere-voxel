# 执行方案 v2 · D1 历史失败独立核查

核查日期 2026-12-05。读取已留存的浏览器读回、玩家原截图、隔离候选 manifest、候选源码和历史 QA 报告。本轮新增真实模型调用 0 次，未读凭证、未开留出题集、未运行原版、未改产品。

**结论：找到五条可以区分的历史失败线索，其中只有一条有玩家原图直接证明 UI 故障，四条以当时 QA 的文字观测为主；其中两条另有对应候选源码可确认错误机制。** 专家 v1 记录“18 次、12 成功、5 失败、1 澄清”，没有逐回合清单、流水或能够唯一去重的请求 ID。以下五条与该汇总的失败类型相符，无法证明与其统计样本逐条对应。另有第二张玩家原图，证明另一次 UI 超时；目前无法确认该回合是否真的抵达供应商，或是否纳入原汇总。保留 18 为历史汇总数，禁止用本报告补造 18 条请求、供应商确认或逐回合预算记录。

## 历史失败及后续改动

| 核查号 | 现场与证据 | 已确认的失败环节 | 仍缺的根因证据、已试修复与签收状态 |
| --- | --- | --- | --- |
| D1-H01 | 玩家普通入口「生成一个飞艇」，21,120 ms，拒绝，世界 v0，只有“收令”阶段亮。回执显示 OpenAI、GPT-6.2-Astra、Fast。原 PNG 见 E04，QA E02:L11。候选 SHA、浏览器版本、Fast 本回合服务端回执均未知。 | 宿主找不到可用落点，用户看见的是明确拒绝。后续源文件 E14 的同文案分支对应 `NO_VALID_PLACEMENT`，可由地形、尺寸边界、玩家或物体碰撞任一组合触发。 | 未保存该回合拟选锚、模型包围盒、实际障碍和逐点拒绝原因，无法锁定具体哪项约束。开发扩大前向/侧向搜索，提供分项原因和同一计划转向重放。旧定向回归支持功能意图；原失败场景的重放、复用计划仅一次模型调用和合规落档都未复验。E02:L11,L14。 |
| D1-H02 | QA 航艇实验「生成一个飞艇」，13,804 ms；已见粗框，施工前拒绝。E02:L12。此回合精确模型、候选 SHA、最终输出、读回、录像与事务版本未知。后来的成功样本是 Luna/Fast，不能套给失败样本。 | QA 当时将阻断归于船体、尾翼、螺旋桨占据冲突。由于原始模型模块未留档，冲突组合目前只属于当时观测。 | 实施有界局部占据分配，保留细节格和完全冲突的拒绝。再发同一句，另一次模型结果 13,793 ms 成功并可见（E02:L12–19）。不是同回合、同计划、同产物 A/B；只确认历史新样本能通过。 |
| D1-H03 | 普通 QA 预检「生成一个小马」，15,268 ms，GPT-6-Luna 回执后拒绝，界面 `Solid geometry overlaps another module`，没有小马，世界 v0。候选为 `0e94d881886be1e172a85133db95f347e78d19ea` 加 E09 冻结补丁，端口 29352。E03:L3–6；未找到该次原模型计划、回执原件或浏览器截图。 | E10:L217–225 独立证实严格实心体素交集会返回该错误。历史离线最小对照的躯干和颈部一个格重叠时拒绝，贴边时通过；该夹具验证机制，原次冲突模块的身份和坐标未知。 | 增加模块 ID、相交范围和一次有界整理。夹具可修一个格、完全覆盖仍拒绝，早期组合构建仍有 TS 错误（E03:L10–24，E11）。后来可见的参数化小马路径是另一次模型与候选，不能签原开放计划。 |
| D1-H04 | 只调模型提示的体素小马首轮，Luna / Fast，16,028 ms 后结构校验拒绝，世界 v0。与 E02:L32–33 的「生成一个小马」同段；原始浏览器 readback、请求 ID、具体校验字段和产品快照未找到。 | 已定位为结构校验级拒绝。尚无依据将它与 H03 的同一重叠检查等同。两个耗时和候选叙述不同，暂保留两个观测。 | 后一轮由真实模型选择参数化小马并交沿用的放置、存档管线，9,176.6 ms 可用、世界 v1，仍无首施工达标或碰撞通过。小马合流产物 E08 manifest 是 dirty 基线，不能证明其就是 16,028 ms 失败构建。 |
| D1-H05 | 隔离端口 29371「生成一个飞机」，GPT-6.2-Sol / 中 / Fast 为当时 QA 所记录选项。收令 9.7 ms，开轮 6,215.4 ms，首推理 16,128.1 ms，首输出 16,286.6 ms，27,060.6 ms 终态超时。无粗框、无施工、无可用帧，世界 v0。E02:L73–74；候选 `sdk-stage-tnSHMa` 由 E06 绑定 `0e94d881886be1e172a85133db95f347e78d19ea` 的 dirty 快照及固定 SDK。 | E07:L162–189 确认 sidecar 整次请求 27 s 截止，先起计时后进入 `runPrivateTurn`，因此前置开轮消耗约 6.215 s；开轮到首输出约 10.071 s，首输出到客户端终态约 10.774 s。现场失败是截止线内未取得可用计划，不能证明供应商自身超时、最终几何错误或画布故障。 | QA 叙述有阶段数值，无该次实际 RPC、HTTP 原件和 token，不能查明截止前的输出内容或本回合 Fast 生效。V3 相同提示不同产物、独立样本 11,174.6 ms 可用、世界 v1（E02:L81–83，E12），粗框 10,530.5 ms、首施工 10,779.2 ms 仍超当时硬线；不能签可重复修复。 |

## 不应混入这五条的独立现象

- **玩家飞机超时原图。** E05 显示「生成一个飞机」在 27,131 ms 被拒绝，世界 v0，选中 Sol/中/Fast，终态只显示“真实模型”。这与 H05 相同体验、不同观测；E02:L73 明确记录为先有玩家截图、再由 QA 在另一个端口单次真实复现。原图不能证明当次已通过订阅开轮及实际档位，不能与 H05 合并或擅自为已发生 18 次加一。
- **无配置和额度拦截。** E15 显示小马请求 29 ms 拒绝，“真实模型尚未配置”；E16 显示天安门请求 16 ms 拒绝，“本次运行的真实模型请求上限已用完”。均无供应商开轮回执，按普通玩家路径可见失败留存，并记录供应商调用是否发生未获证明。
- **澄清须看语义。** 旧架构对明确「生成一个小马」的澄清（E17:L7）反映当时受限输出协议，不能称为正确造物；泛指飞行物时询问类型（E02:L65–68）是另一个可正确的负例，随后「飞机，前方」完成是新回合。历史台账缺少唯一关联，无法判断 v1 记录的那条澄清指哪一个。
- **观测器超时不等于造物超时。** V13 蓝拱门 E18 已 `committed`、rev1、真实穿门和碰柱。内置浏览器下载审计文件超时，阶段数值来自只读观测，是证据采集缺口。画面仍偏灰，是另一项“正确颜色”缺陷。V15 E19 为不同产物、不同模型结果的蓝石正例。两轮无法做单变量性能比较。V15 审计下载用零真实调用的夹具另跑了成功/取消/拒绝三种终态（E20）。
- **取消残影是 UI 失败。** E21 在受控模型回复下以普通入口取消，0 次订阅调用，晚到计划/构件未落档、rev0；E22 两张画布 PNG 的哈希相等。仅证明诊断组合取消后残影，不等于真实模型失败或 V16 原样实测。真实模型失败、产品提交失败、预览残影和采集器超时分别计数。
- **世界提交和物理体验分两道判据。** V4 木箱一次真实回合落档且可见，实体能阻挡，但推动和刷新恢复未达标（E02:L97）。可记录产品交互/持久化缺陷，不能将成功造物重写成模型生成失败。

## 证据清单

E01、E02、E03、E17 是历史叙述。E04、E05、E15、E16 是原始截图，只证明可见事实。E06、E08、E12 为构建身份，原始文件写的是 `trackedClean:false`、`browserBackend:unverified`，三者的 `gameSha` 都是相同父提交，运行内容不能仅按这个 SHA 去重。E07、E10、E14 为代码证据，E14 来自后续 H 源码，均不可替代原始线路。E18–E22 是后续或夹具原件。哈希为本轮直接计算，报告库路径以 H 为根；玩家截图来自本机临时附件，基线归档应按下列哈希核对后另存。

| ID | 证据路径 | SHA-256 |
| --- | --- | --- |
| E01 | `docs/reports/EXPERT-analysis-and-plan.md` | `dbf8daaddfbfb2b9e5526bbd1955d0142b9f615f024ecc0d07de65f5f10fa8ab` |
| E02 | `docs/reports/QA-model-generation-experience.md` | `2a47d6c2c3a6b3b31a44568549c424907a13e881d2222182550b3992c05fe7d4` |
| E03 | `docs/reports/P0-qa-draft-feedback.md` | `7ba9f36944cdf9a9ac49d50caae40d16e8dc894bcfeb95af7cee2c56944262ef` |
| E04 | [飞艇无落点截图](/var/folders/dh/pwdlcl4144d8p11fh_skkzcm0000gn/T/codex-clipboard-848e07b1-942d-44b6-b3be-5e194dc00c52.png) | `03ec83313f2ee29be67d6735e4e68b7dd35980eae0637d82b770321631e98195` |
| E05 | [玩家飞机超时截图](/var/folders/dh/pwdlcl4144d8p11fh_skkzcm0000gn/T/codex-clipboard-90fbc682-7d16-4ea5-b786-566f5b1c9a63.png) | `5dd5e8410bbe32288303d781e1a242551c1e0722b6f0e3baba1a8b374f518d2c` |
| E06 | `.runtime-cache/qa-lifecycle-v2.BMOJmj/.runtime-cache/sdk-stage-tnSHMa/candidate-manifest.json` | `2a7e6d72c987c3ad9b27bffa8b6c56d7ab6df7343004a2a9592c9e29093fd0ab` |
| E07 | `.runtime-cache/qa-lifecycle-v2.BMOJmj/server/mimi-sidecar/codex.ts` | `74d05517c39ffaa8a33564328074768460fa62fac2e19042548e996d59ea29f6` |
| E08 | `.runtime-cache/qa-parallel-retest.mOPUVX/.runtime-cache/sdk-stage-tnvmEo/candidate-manifest.json` | `5ceee1eb027e0e927979e29b9abfc1eca27022fa5928dc616c9bfeb494e164d7` |
| E09 | `.runtime-cache/qa-p0-observations/preview.patch` | `a78fdb757372a866b7a76c8875b51503044b17a3deb08fb32688afec47b6cf5c` |
| E10 | `.runtime-cache/qa-p0-observations/draft.OCZQfZ/src/content/internal/grid-lgg.ts` | `fc2c126c33a39ccfab9e4772b32534bc198efe55610540fc8b2f0c95f1fe21f6` |
| E11 | `.runtime-cache/qa-p0-observations/repair-build.log` | `ae7290382c04d5e3639eb968e07d5d67eba5a9a6f502f68aeeb660eeb00f92af` |
| E12 | `.runtime-cache/qa-playable-v3.tBf4oF/.runtime-cache/sdk-stage-hYporP/candidate-manifest.json` | `fbf5ee4b5effdcb00de8160f7706244331ec0bda8704aff56d36829746ba5a3d` |
| E13 | `acceptance/mimi-live-evidence/preflight-status.json` | `28cff1400e5d9dc16039528ce9da9059a71fc955173ee61faaafb5c08f002ec7` |
| E14 | `src/world/internal/model-structure-placement.ts:450–531` | `818660bbc0031577e015afe6cd4a483c0eece68cb84453235d64c65990d0e096` |
| E15 | [真实模型未配置截图](/var/folders/dh/pwdlcl4144d8p11fh_skkzcm0000gn/T/codex-clipboard-e37b3ace-e25e-4af1-95c3-1297a7ab6b84.png) | `6485a9bda0a0de0257b5ae8e17b23eaf8826b2fd9bf993ec5c054ef3d2f1bcab` |
| E16 | [本次运行额度拦截截图](/var/folders/dh/pwdlcl4144d8p11fh_skkzcm0000gn/T/codex-clipboard-1f2af919-3120-4b34-99b3-128af7a13a3c.png) | `8ea383b5a72097354590a872604e2ab9b986174304c8f782feaebd41eacc35a2` |
| E17 | `docs/reports/P0-minimal-loop.md` | `8636298ba0f2ea1e368afde2c4c6de77968b759a07f0a442346acae2f8ee20f2` |
| E18 | `.runtime-cache/qa-v13-player-arch/readback.json` | `ae17183a88a57cb0a744e1002e968128800c1d181ba50984461d316ae3f23a02` |
| E19 | `.runtime-cache/qa-v15-candidate.QIWjUA/.runtime-cache/real-blue-arch/readback.json` | `d3fb489a63269812af331c18309409ee571862a31b3ccba79a89267f6b325fd4` |
| E20 | `.runtime-cache/qa-v15-audit-download.GcOfME/readback.json` | `32f43205c0272fa9832ec2fc4e2768aabbf7b64ac4fe81ea58033ad352d0ff09` |
| E21 | `.runtime-cache/qa-v16-envelope-v3.4xAHNh/readback.json` | `1c203d17997823769fa257c673fb906f24def29655a38d4722427084f25b8b8e` |
| E22 | `.runtime-cache/qa-v16-envelope-v3.4xAHNh/01-coarse-envelope-visible.png` 和 `02-after-cancel-and-late-final.png`（相同值） | `ad6e2e1101c83cd172e919556718f99c8c81d0449a8ce4975ea9d215a27dc1fe` |

## 后续记录与停线

E13 仍为旧预检配置未开、已用 0 / 剩 200。查到旧路径 `.runtime-cache/mimi-call-ledger.json` 不存在。该预检没有覆盖普通入口，不可用来否认历史真实调用或证明账户余额。v2 的 1,000 上限按批准预算执行，至少保留计划中已发生 18 次的历史占用；账号真实账单与既存调用尚待 A6/E6 对账。

用录制或夹具回种落点无解、几何相交和超时三类。每个新失败都保留同一回合浏览器请求与终态、sidecar 处理阶段及原因、供应商请求与有效回执、世界版本前后与可见画面。只有获得上述实际记录，才能将历史阶段状态、Fast 和模型身份提升为已确认。后续 D2 的 30 次基线和 K3 正式样本应重新从冻结候选采集，本表不充当性能分母，不支付重跑历史样本以追补不可重建的数据。
