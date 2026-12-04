# K0-Q 恢复启动记录（STARTED）

- **启动时间**: 2026-12-04T14:26:00-08:00
- **替代依据**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-execution-plan-v2.md`
- **精确只读基线路径**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/qa-v16-locomotion.P8tyrj`
- **基线 HEAD SHA**: `d85256827169d3d94e91296aeed10276f79b841f`
- **固定 SDK Digest（来自基线脚本）**: `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **复用脚本路径**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568-continuation/cold-start/measure.ts`
- **唯一可写输出目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q/`

## 边界承诺

- 不修改任何正式源码（K0 未封存前产品补丁仅作为隔离候审稿件留在 `H/.runtime-cache/expert-v2-gemini-q/`）。
- 零真实模型调用、不运行原版、不读取留出题集与凭证、不触碰用户存档和端口 29354。
- 复用 `measure.ts` 的无头/可控启动模式，不与 GPU 性能组并发争抢资源。

## 当前推进顺序

1. **A8 三项可回种门禁**（复现/回种测试脚本 + 纯基线 vs 注入对照候选证据）：
   - 双标签锁释放后不能自动进入（已知实测 `>= 8s`）
   - 取消后粗框残影（旧 v3 诊断，纯 V16 建造取消正对照通过）
   - 终态迟到二次提交（正常入口及同回合固定步版本观察）
2. **A7 度量校准**（外部录屏/帧读回测“回车到线框出现”与内部 `performance.mark`/时间戳对比，偏差判据 `<= 2` 帧）。
