# E2-11 · FX-03/FX-04 普通对话的火源和天气提议

原版 AC-FX-03 先在干地说「点火」，再用同处水或雨观察真实火格。AC-FX-04 说「下雨，东风改成西风」，再停雨并重复停雨。《现有游戏能力清单》还用「从东向西」举风的实际去向。原版 `tools/lc/prairie.py` 的 `mimi.field` 用一个请求号和世界版本提交实际源，`mimi.weather` 把雨风值合进一笔可撤销事务。`LCEnvironment.cpp` 的未设雨强和风速均为 0。未从原版找到自然语言「下雨」使用的固定正雨强，`bridge/check_single_session.py` 仅要求实际 `rain_rate > 0`。

## 提议和授权

建议 `PlannerService.fireWeatherAuthorization?(input)` 区分以下互斥结果。

| 玩家原话 | 建议授权 |
| --- | --- |
| 「点火」「在这里点火」 | `{kind:'ignite-here'}`，有实际可站立表面才生成当轮临时 `f1` |
| 「下雨」「停雨」及同一条中的明确改风 | `{kind:'weather', rain?:'start'\|'stop', windToward?:'east'\|'south'\|'west'\|'north'}`，至少一个字段 |
| 同句的条件、否定、引用、多个相斥解或无法解析的实际目标 | `{kind:'clarify'}`，该轮只有澄清权限 |
| 无关对话 | `null`，保留既有请求协商 |

`ModelPlanOptions.fireWeather?: ModelFireWeatherContext` 建议为 `{proposal: ModelFireWeatherIntent | null}`。该提议严格匹配这轮原话与 H 实际绑定。点火用 `{kind:'ignite-here', targetRef:'f1'}`，天气复述上表的有限枚举；没找到实际站立目标或需要澄清时为 `null`。`ModelFireWeatherResult` 建议为 `{kind:'fire-weather', fireWeather:ModelFireWeatherIntent}`。模型原文沿现有信封使用 `action:'fire-weather'` 和 `fireWeather`；该轮只准完全复述唯一预先授权提议，或用 `action:'clarify', fireWeather:null`。其余协商保留的字段必须为 `null`。代码在客户端和侧车独立核对形状、原话授权、请求号及原文。禁止模型提供坐标、实体或火源真实 ID、风速、雨强、角度和其他写操作。

「东风」是从东吹来、去往西。「西风」去往东。「从东向西」明确去往西。故「东风改成西风」会设置 `toward east`；「改成从东向西」或「改成东风」设置 `toward west`。原版 `LCPrairieField.cpp` 用水平分量 `(cos(yaw), sin(yaw))`，C 的 ForgeaX 契约是 `0°` 向 `+X`、`90°` 向 `+Z`，Y 向上。原版未明确这里的罗盘与世界轴映射，由 H 在关卡绑定固定。若绑定 `+X` 东、`+Z` 南，去向 `east/south/west/north` 分别对应 `0°/90°/180°/270°`。命名风向只改角度，保留现有风速。自然语言 `start` 表示开启雨，由 H 使用经确认的正雨强，不在 E2 指定新默认值；`stop` 只清雨强，天气本来无变化时不得写版本或添加撤销记录。

H 在发令时保留真实脚底、槽位、写者会话、世界版本和预约的 `f1`，收到提议后核对范围仍有效，并以同一请求号进入现有 C/F 的原子 `StoredFireWeatherEditRequest`。非发令位置或无真实支撑的点火只能澄清，未覆盖的具名地标不得猜测。火源参数仍用现有普通入口的明确规则。一句雨加风只提交一笔，重复停雨尊重 `NO_CHANGE`。发生版本、会话、场景或目标失效时零写入。混合引水、材质、传送、纯查询或图片的写入不在此次授权范围；非火雨对话的水、材质与旧颜色格式保持兼容。真模型验证仍须经过普通入口与获授权的现有 Codex 路线，甲方配合前记录本地夹具。
