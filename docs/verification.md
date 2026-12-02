# 实施与浏览器验收

2026-12-02 · macOS arm64 · ForgeaX Engine `aca315b7e93a50ce3266c2432e82171bde1073e0` · Modeling `77f74892193cbf5fc4f57b839b5450b6a0fb60bb`

## 官方 Game 3D 模板

固定源码工作区使用 pnpm `12.15.0` 冻结安装，实际生成 `.modules.yaml` 和 `@forgeax/engine` 工作区链接。已装 CLI 在 Apple Metal/WebGPU 的真实 Chrome 中通过 `project play --backend hardware --require-ui`。官方报告记载首帧可见，出生、观察、行走、跳跃四步通过，行走位移 0.83 米，浏览器页面和控制台错误均为零。试玩使用首次启动产生的 Vite 和 Pack 缓存。 [原始证据](evidence/20-i0-official-template-install.json) · [出生截图](evidence/21-i0-official-game-3d-spawn.png)

独立 SDK 的封存件、`project check` 和 Web Release 试玩仍待签收。源码工作区的 `pnpm exec` 在包装检查阶段主动解析 `workspace:*` 并报错，已装 CLI 的对应 `project check` 在 45 秒内未返回。日常使用按 [本仓启动方式](../README.md#本机启动) 取同源的 CI Core 和 shader。

## 体素主游戏

房屋保存稳定 ID、坐标、楼层和门框材质。每次结构编辑从同一组 0.25 米体素占据派生 GPU 网格与 Rapier 碰撞，在同一候选提交中接受更新。Modeling Pack 提供独立门框 MeshBin。两层之间保留实际楼梯洞，KCC 用真实几何约束行走。屋内拒绝拆除脚下结构，撤销在屋外生效。

IndexedDB 在一个事务里提交世界和回执，Web Locks 在同源同存档内限制并行写入。若应用更新失败，游戏以最近持久化的世界重新建场。房屋与编辑历史随浏览器用户目录持久化。重新打开时人物从固定出生点开始。

### 文字入口与存档通过

真实 Chrome `158.0.8127.89` 中用普通界面输入造屋，KCC 从门洞进屋，得到同一间 `house-1` 的二层，再走楼梯到人物中心 `y=2.72 m`。二层撤销被拦截，出屋后撤回为一层，从版本 2 变为版本 3。完全关闭 Chrome，再用相同用户目录重开，加载的是同一原件和版本 3。随后将同一门框改蓝并保存为版本 4。页面错误与站外请求均为零。一次文字提交到已保存画面的观测为 131 ms。领域测试 3 项通过。 [浏览器回执及测时](evidence/22-voxel-text-journey/journey.json) · [进屋](evidence/22-voxel-text-journey/03-entered-house.jpg) · [二层](evidence/22-voxel-text-journey/05-upstairs.jpg) · [撤销](evidence/22-voxel-text-journey/06-undo-floor.jpg) · [重开后门框为蓝](evidence/22-voxel-text-journey/08-painted-same-house.jpg)

### 说话造屋待通过

真实 Chrome 已从物理麦克风收到声音。使用 Mac 扬声器播放一段合成普通话，回收的录音信号峰值为 0.354，播放时 RMS 为 0.0497，背景 RMS 为 0.0024。游戏最终转写为 `[unk]`，没有生成房屋。另一次物理录音得到了错误转写。用同一个浏览器内 Vosk 模型直接解码原 WAV 时，两段造屋语音均能得到正确转写。这些结果把剩余问题定位在实际输入音质及模型对实体麦克风音频的识别上，完整语音造屋和端到端时延尚未通过。 [语音诊断](evidence/23-voice-diagnostics.json) · [麦克风端到端结果截图](evidence/23-voice-physical-result.jpg)

## 复现命令

```sh
stage=$(python3 launch.py /path/to/forgeax-engine /path/to/core-build-a1 \
  /path/to/hello/character/dist/shaders/manifest.json --stage-only | tail -1)
runner=$(mktemp -d)
npm install --prefix "$runner" --ignore-scripts playwright-core@1.56.1
node --test world-state.test.mjs
node browser-acceptance.mjs --stage "$stage" --runner "$runner" \
  --audio /path/to/mandarin-build-house.wav --out test-results/journey \
  --physical-microphone
```

只复验体素和存档时，省略 `--audio` 与 `--physical-microphone`，改用 `--text-build`。

在 macOS 上，`--physical-microphone` 使用系统扬声器播放一段中文语音，由 Chrome 通过浏览器正常麦克风权限采集。运行前准备包含「造一间小屋」的 WAV，确认系统允许 Chrome 使用麦克风，并确保扬声器可被麦克风听到。省略此参数时可让 Chromium 的 WAV 测试设备充当音源，Chrome 沙盒继续启用。本机的 Chromium WAV 测试设备报告文件读取失败，Chrome 音频处理器收到的是零值样本，因此本机优先走实体麦克风路径。 [Chromium 虚拟音频设备开关](https://chromium.googlesource.com/chromium/src/+/HEAD/media/base/media_switches.cc)
