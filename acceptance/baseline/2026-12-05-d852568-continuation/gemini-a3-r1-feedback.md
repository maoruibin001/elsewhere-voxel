# K0-A3 独立验收打回第 1 轮

V16 d85256827169d3d94e91296aeed10276f79b841f。原 A3 补丁哈希 2f8fddf4019893f896d5693c15c9aeae0e119018d8c10aa82bd5d3952a1c44b2，依赖未获签收的 A2 初版，开发夹具 3/3，独立 2/8，实际订阅 0。详见 H/acceptance/qa-v2/a-lane-preflight/A3-initial/independent-readback.json。

独立失败一律使用无效假标记等合成夹具。本轮禁止用真实账户验证脱敏。修复 A3 单独工作线及夹具断言：

- RPC 持久存档漏出内联 image data URL、account_id、access_token、refresh_token 和 error text 中带标签的假凭证。测试 camelCase、snake_case、结构化或文本错误与图像。如果安全分类不充分，默认不留敏感 payload，保留脱敏注记、时标、方向与回合关联。
- 缺实际 turn 档位时线路摘要保持未知，但 public route 沿用线程 priority，误表实际；精确限制默认 Fallback，不要把请求/目录属性当本回合确认。fixture 明示 effort 也要归档。两个明确档位字段彼此矛盾必须拒绝，不接受优先级覆盖。
- last、total 分开并只跟本 thread/turn。旧序号/迟到重复不可覆盖最新值，保留原始次序及拒收记录。
- 原 A2 未签，R1 有独立目录。不得覆盖 A2/A6 制品或动正式代码。把精确有效的 R1 patch 和目标化用例写到独立目录，声明 patch 基线及与 A2 R1、A6 原版的排序；本机 Node 权限受限由独立 QA 执行，不用虚构结果。固定 SDK，0 真模型，禁止读取凭证、留出题，勿碰 29354、main 和 integration。
