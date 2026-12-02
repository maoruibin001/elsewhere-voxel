# I-01 同次正式绘制的采集读回

请求 C 在 `src/contracts/services/capture.ts` 增加场景采集编码服务 `SceneCaptureEncoder`（`scene-capture-encoder@1`）。I 单负责需求 §7。此接口让正式渲染与 I 之间只传像素及相机数据。

```ts
export interface SceneCaptureFrame {
  readonly camera: CameraMetadata;
  readonly rendererFrameId: number;
  readonly deviceGeneration: number;
  readonly graphGeneration: number;
  readonly colorSpace: 'srgb';
  readonly format: 'rgba8unorm' | 'bgra8unorm' | 'rgba8unorm-srgb' | 'bgra8unorm-srgb';
  readonly bytesPerRow: number;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface SceneCaptureSource {
  /** Draw and observe the same ready frame at the requested simulation tick and revision. */
  sample(frame: FrameMetadata): Promise<SceneCaptureFrame>;
}

export interface SceneCaptureEncoder {
  pair(source: SceneCaptureSource): {
    readonly rgb: CaptureChannelSource;
    readonly camera: CaptureChannelSource;
  };
}

export const SceneCaptureEncoder = defineService<SceneCaptureEncoder>('scene-capture-encoder@1');
```

- 提供者同步确认要绘制的模拟 tick、世界版本和分辨率，从该次准备好的相机取出 `CameraMetadata`，用实际 SDK 提交的 receipt 观测 `final-display`，核对 frame ID、device generation 和 graph generation。不同 tick、版本或准备未就绪的绘制不得用来填补空缺。
- 相机使用无抖动的透视投影和列主序米制 `cameraToWorld`。当前固定版 SDK 只能证明请求到的 sRGB RGBA/BGRA 显示字节。尺寸来自同帧的相机和渲染目标；`bytes` 允许 GPU 行对齐和最后一行无补齐。
- `bytes` 的底层 `ArrayBuffer` 由采集方接管，可通过 WorkerPool 转移。接口不传递 WebGPU、ECS 或渲染器对象。编码和校验在源之外。
- I 提供 `SceneCaptureEncoder`。正式渲染提供者声明 `requires: [SceneCaptureEncoder]`，用 `pair(source)` 得到 `rgb`、`camera` 并登记到 `CaptureChannels`。每个帧标识只提交一次 SDK 绘制，编码路径容量为一帧。游戏未安装渲染采集供者时，旧的 `CaptureService` 和其余通道照常使用。
