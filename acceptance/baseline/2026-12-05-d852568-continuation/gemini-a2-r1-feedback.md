# K0-A2 独立验收打回第 1 轮

固定基线 `d85256827169d3d94e91296aeed10276f79b841f`，被验补丁 SHA-256 `c89be162548386a71d1dd125f8f576270f2eb66dc21efb4f5713d1495e68de57`。开发夹具 4/4，独立夹具 3/6，真实 turn 0。

三处应拒绝、实际均返回 HTTP 200 且打开了一个夹具 turn：

1. 标准启动没有两个新增环境变量，CLI 为 0.174.0。未发生任何版本探针，说明正常入口绕过守卫。
2. CLI 返回 0.173.0.1，初始化报告精确 0.173.0。
3. CLI 返回精确 0.173.0，initialize user agent 独立返回 0.173.0.1。

独立读回：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A2-initial/independent-readback.json`。期望正式构建/服务启动总是从已钉死配置得到版本，缺失或不一致在供应商调用之前明确失败；正例 0.173.0、故障后真实模型请求数为 0、目录只读模式、旧契约仍工作。校验 schema 资产的真实 SHA 或说明当前如何绑定那 484 份。不能把用户提供的非标准后缀或未锚定正则当精确相等。

只在独立源码副本产出 `k0-a-metrics/patches/A2-codex-version-guard-R1.patch`、新候选独立测试与结果清单，明示补丁基线与适用顺序；不要覆盖已核查的 A2 原版，也不要覆盖正在产出的 A3/A6。K0 封存前只交候审补丁，不修改运行版本和共享产品代码。不读凭证、留出题、原版运行或真模型。
