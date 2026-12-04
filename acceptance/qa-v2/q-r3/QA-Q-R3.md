# Q R3 独立终验

**BLOCKED，最后一轮后仍有产品门禁假绿。** Q R3 保留真实诊断证据、修复了原两条空案例误判。现版仍未核对 G2 固定画面区域和 G3 真实终态／时间线，不能用产品模式的绿色结论签收。已有 R1 的 A7 无头校准与 A8 三个真实回种仍可作为诊断依据。

## 固定源码与回归结果

- 固定产品 V16 `d85256827169d3d94e91296aeed10276f79b841f`，官方原阶段 `sdk-stage-PmyYDA`，manifest SHA `fbba8e431b138213beabb0696f127f6cb6a3587270ba9ee8c17b3bbc1c9438ac`。
- 从冻结 R1 直接应用累计补丁 `67a9bb76483b6670a8652334df3d080ceaab4fc4fa913e66097ab2f21e2a3769`，或先应用 R2 再应用 R3 增量 `3600465761afab9ba069ff5fd2c74b8f26f000fc59e569b397a67c119d455a16`。两条路均应用成功，源码树一致，六份运行用文件与开发交件逐字节相同。四个浏览器场景脚本和共用 harness 都沿用 R1 原字节，本轮改的是编排器。
- 开发旧契约 4/4 和新增 4/4。独立沿用原反例，以真实 R1 G2/G3 失败读回作为输入，仅重绑新编排器导入。真实原件仍为 FAIL；两个修改为 `PASS` 加 `cases:[{}]` 的样本都转为 ERROR，分别返回 `G2_PURE_REQUIRED_CASES_MISSING` / `G3_PURE_REQUIRED_CASES_MISSING`。
- 独立将未经改动的 R1 八步浏览器证据逐项重喂新编排器。诊断最终 PASS / 0；产品最终 FAIL / 2，明确三个原产品失败，从未把超时或缺证据误算为行为失败。原始 R1 真证据体现 A7 三组最大 0.55 帧与三种变体成功触发失败，无需重启浏览器。

[源码身份](identity.log) · [8/8 TAP](contract.tap) · [原独立反例复跑](independent-on-r3.json)

## 仍未闭合的回执冲突

1. **G2 假绿。** 在真实规划取消残影的读回副本保留 `residualRatio:1` 与 `ghostCleared:false`，将 after ROI 从原掩膜移到另一块，令其与 preview ROI 不同，并把残留像素写成 0、浅层结论改成 PASS。编排器仍给出 `PASS/identityVerified:true`。`run-k0-q-suite.ts:387–418` 只检查 ROI 的四项个数和纵向起点下限，没有核对固定 ROI 或双方同一区域，也没有检查计数与其派生标记。
2. **G3 假绿。** 在真实“拒绝 422 后迟到成功”读回副本，把总计、末帧、重开的版本改称 0 且声明 PASS，保留真实 `revisionTimeline` 0→1→1 与页面“「小木箱」已经建好”。编排器仍给出 `PASS/identityVerified:true`。`run-k0-q-suite.ts:490–517` 只检查 `revisionTimeline.length`，没核时间线与末帧/重开读回的冲突。未改动的 G3 场景脚本也没有输出实际观察到的 HTTP 终态证据字段，编排器无法验证预期 422 与其后晚到 final。场景标签和 POST 次数不能提供这一读回。

这两个输入都只改独立测试内的克隆，真实 R1 原件未变。反例脚本退出 1，表示验收器仍把相互矛盾的读回判为绿。补丁范围没有新增实际浏览器产物缺口需要重跑，本轮实际模型 0、浏览器新增运行 0，产品、固定 SDK、原版和用户数据未改动。

[独立回执冲突和真实归档裁决](qa-observed-fields.json) · [探针源码](qa-observed-fields.mjs)
