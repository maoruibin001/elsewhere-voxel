# K0-Q R1 独立复验

**A7 无头校准 PASS，A8 三类真实故障回种均能被门禁识别，纯 V16 的 A8 产品门禁 FAIL。** 原样套件退出 0，八项均有有效证据，逐项行为结果见下。

固定 V16 `d85256827169d3d94e91296aeed10276f79b841f`、重建 stage `sdk-stage-PmyYDA`、Chrome 158.0.8127.108 无头。以原样冻结脚本和作者发布命令运行。浏览器和模型夹具 各自位于新隔离上下文、本地临时端口和目录，实际模型请求 0。用户地址、产品工作树、SDK 和存档均未改动。

- stage manifest SHA-256 `fbba8e431b138213beabb0696f127f6cb6a3587270ba9ee8c17b3bbc1c9438ac`。
- 游戏入口磁盘和原样 stage HTTP SHA-256 `4a9cea4a1127b29f14abbcd75ab4ec1c3fb03e5507a626224bfdce3a732bae17`。
- 固定 SDK 包实测 SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。
- 冻结原件及命令见 [输入摘要](inputs.txt) 和 [启动命令](command.txt)，读回和截图见相邻 run 目录。

## A7 外部画面校准

| 样本 | Enter 到外部青框 | 内部粗框时间 | 绝对帧差（60 Hz） |
| --- | ---: | ---: | ---: |
| 1 | 434.79 ms | 426.2 ms | 0.52 |
| 2 | 432.50 ms | 423.4 ms | 0.55 |
| 3 | 424.66 ms | 416.3 ms | 0.50 |

三次普通 MIMI 输入从真实 Enter 打到同源离线夹具，外部 Chromium PNG 全部检测到 431 个线框像素，目视确认第一帧原图。三次均在两帧容限内。两帧使用 60 Hz 时间换算，浏览器外部 CDP 合成帧采样较稀，第一对 PNG 保存原图，其余保留数字样本。这里的结论是隔离无头环境的时钟校准，有头验收和真实模型性能尚未测量。[A7 原始三个样本](run/a7-calibration-samples.jsonl) · [普通输入后首张青框 PNG](run/a7-sample1-first-wireframe.png)

## A8 实际行为

三个故障回种与正常对照均跑通，纯 V16 仍有三项真实行为不达标。

| 门禁 | V16 | 正向对照和回种 |
| --- | --- | --- |
| 双标签锁恢复 | 首标签关闭后 8642 ms 未自动入场，第二标签提示已有其他页面打开世界 | 真 Web Locks 排队对照 1164 ms 自动入场，其后推进 22 固定步。强制立即返回后 8652 ms 未进场，包装器命中 1 次，游戏 HTTP 入口字节未改 |
| 取消后粗框 | 施工取消 431→0 青色掩膜像素，规划取消 431→431；两者均世界 rev0 | 隔离代理命中渲染 chunk 唯一 `frame.release(owner)`，施工取消也留下 431→431 且世界 rev0。对照及回种均前进 21 tick。已目视核对同机位 PNG 的真实青色框 |
| 终态后迟到写入 | 主动取消后晚 final 保持 rev0 / reload0。收到拒绝 422 后晚 final 200 实际写出一个箱子并重开保留 rev1 | 正常单一 final 只提交一次并保持 rev1。变体在单 POST 中观察 rev0→1→2，124 固定步，重开保留 rev2 和两个结构 |

G2/G3 的可接受性依赖这些行为、readback 与变体字节，见 [施工取消无框控制图](run/gate-2-pure-build-cancel-after-cancel.png)、[施工取消后回种残影](run/gate-2-injected-ghost-reseed-after-cancel.png)、[迟到写入原始读回](run/gate-3-late-second-commit.pure.json) 和 [二次提交原始读回](run/gate-3-late-second-commit.injected-reseed.json)。

## 编排剩余问题

- 缺 JSON、子进程信号及未命中注入已分类为 ERROR 或 NOT_RUN。独立合成元数据探针确认，若只提供 `outcome:FAIL` 和 `injectionVerified:true`，即使没有任何产物身份，也可被编排器归类为真失败。该探针不计入实际行为证据。
- 顶层退出码只表达有无 ERROR/NOT_RUN。若 A7 超容限、对照转红或预期回种转绿，顶层仍可退出 0。真实结果应逐项读取。
- 编排器的 A7 参数透传为 `--a7-samples`，A7 只读取 `--samples`。本轮要求和默认值均为 3，实际已取 3 组。更改样本数应使用子工具正式接受的参数，或修好编排转发。
- 这次使用全新输出目录，避免前次数据混入。编排器无总的每子项进程超时或清理旧证据文件。本轮通过同一冻结源码执行并独立复算变体 SHA，之前的交付方报表不参与这次裁决。

[独立编排探针](qa-orchestrator-contract.json) · [原样套件 stdout](stdout.log) · [原样套件 stderr](stderr.log)

[逐项八组汇总](run/k0-q-summary.json) · [QA 重算原入口和两份变体摘要](independent-readback.json)
