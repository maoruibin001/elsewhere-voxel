# Elsewhere · ForgeaX 体素版

在草原里用语音或文字造一间小屋，从门洞走进去，再给同一间小屋加层。房屋、颜色和撤销历史保存在当前浏览器的本地存档。此仓独立运行，主游戏入口是根目录的 `index.html`。

## 本机启动

需要支持 WebGPU 的 Chrome、Python 3.11+、Node 22+、npm、Git、patch。准备以下三个固定输入路径。

| 输入 | 固定来源 |
| --- | --- |
| Engine Git 仓库 | 包含 `aca315b7e93a50ce3266c2432e82171bde1073e0`，其 Modeling gitlink 为 `77f74892193cbf5fc4f57b839b5450b6a0fb60bb` |
| CI Core 解包目录 | ForgeaX Engine CI run `46791606497` 的 `core-build-a1`，artifact `15562816105` |
| Shader manifest 文件 | 同一 CI run 的 `app-dist-0-a1`，artifact `15560639791`，取 `hello/character/dist/shaders/manifest.json` |

启动器核对 CI Engine 提交、Modeling gitlink、Rapier/Modeling/WGPU WASM、shader 和门框资产摘要。CI 的临时 artifact 到期后，启动需要同一版本的团队封存原料。 [ForgeaX Engine CI run](https://github.com/ForgeaXGame/forgeax-engine/actions/runs/46791606497)

```sh
python3 launch.py /path/to/forgeax-engine /path/to/core-build-a1 \
  /path/to/hello/character/dist/shaders/manifest.json
```

用 Chrome 打开 [本地草原](http://127.0.0.1:29341/)。以后从同一个地址和浏览器用户目录打开存档。首次准备语音会下载 `vosk-model-small-cn-0.22` 并校验包体，可用 `--speech-model /path/to/model.zip` 提供已缓存的原包。运行时的中文听写在浏览器本地完成。 [Vosk 官方模型列表](https://alphacephei.com/vosk/models)

本机验证使用仓内已忽略的 `.runtime-cache`。若目录仍可用，可直接从仓库根目录执行 `python3 launch.py ../forgeax-engine .runtime-cache/core .runtime-cache/shader-manifest.json --speech-model .runtime-cache/model.zip`。

点击「开始说话」，等提示开始录音，说「造一间小屋」，然后点「结束说话」。WASD 移动，拖动画面转向，空格跳跃。进门后说或输入「给刚才那间加一层」，从右侧走上楼。回到屋外可执行「撤销刚才的操作」。关闭 Chrome 后重开，还可输入「把门刷成蓝色」继续编辑这一间。

验收中的语音输入仍可能转写失败。可先用右侧文字入口完成同一条操作流程。 [浏览器验收状态](docs/verification.md)

## 开发与验收

- 参与拆解和方案评审前，先读 [需求、架构与 Agent 方案单](docs/architecture-and-agent-brief.md)。
- `scene.mjs` 使用 ForgeaX 原生 WebGPU、Rapier KCC 和成对提交的体素渲染与碰撞。`runtime/doorway.pack.ts` 是门框的 Modeling 源，`runtime/doorway.meshbin` 是固定版本产物。
- `world-state.mjs` 规划确定性的建屋、加层、门框改色和撤销。`world-store.mjs` 在 IndexedDB 原子提交世界与回执，并用 Web Locks 约束同一存档的并发编辑。
- `node --test world-state.test.mjs` 跑领域层测试。真实 Chrome 回归与官方模板记录见 [实施与验收](docs/verification.md)。
