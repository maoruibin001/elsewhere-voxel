# Q R2 独立复验

固定 V16 d85256827169d3d94e91296aeed10276f79b841f，官方原样 stage、隔离 WebGPU Chrome，新增真实模型调用 0。Gemini R2 补丁原样应用 R1，脚本字节等同候选。作者 4 个编排契约用例独立重跑 4/4。

运行产品模式、第一个 A7 样本、55 s 子进程 QA 限制时，第三条出现实际超时，正确标成 PROCESS_TIMEOUT 且退出 4。复跑只换回交付默认时限，全部三个纯 V16 现象重现，编排退出 2。A7 样本请求和实际均 1，0.34 帧。R1 已保留完整三个真实回种，此次重点验证 R2 将产品失败与测试错误分开。 [限时结果](product-n1/k0-q-summary.json) · [默认时限结果](product-n1-default-timeout/k0-q-summary.json) · [A7 实际数量与帧差](product-n1-default-timeout/a7-calibration-summary.json)

仍有两个防误报失败。取原始 R1 的 G2/G3 pure 读回（明确 FAIL），保持所有真实身份字段，只将 outcome 改为 PASS，将 cases 改为仅含一个空对象，用模拟子进程退出 0 送入交付编排器。两条均返回 PASS 且 identityVerified=true。说明纯产品 G2/G3 未要求必要的实际语义读回。此为明示合成负例，未改任何原始结果。已退给 Gemini Q R3。 [独立证据与退出](independent-pure-anti-false-green.json) · [最终修复要求](QA-Q-R3-REQUEST.md)
