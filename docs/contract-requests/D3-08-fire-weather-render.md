# D3-08 · 权威地表火势和风雨的原生展示（FX-03、FX-04）

请 C 冻结 `src/contracts/services/fire-weather-render.ts` 的 `FireWeatherRenderService`，令牌 `fire-weather-render@1`。H 把固定场景和 F 活会话绑定，D3 只读已经完成的同一版火格、天气和地表高程。F 求解后同步，绘制前得到真实可见实体绑定。干燥格上没有可信燃烧回执便无地表火，降雨和引水对火格的作用由 F 实际求解。

```ts
interface FireWeatherRenderBinding {
  readonly entity: number;
  readonly instanceId: string;
  readonly partId: string;
  readonly semanticClass: 'environment/fire' | 'environment/rain';
}

interface FireWeatherRenderFrame {
  readonly simTick: number;
  readonly worldRevision: number;
  readonly weather: WeatherState;
  readonly burningCells: number;
  readonly rainDrops: number;
}

interface FireWeatherRenderSession {
  sync(focusMeters: Vec3):
    | { readonly ok: true; readonly changed: boolean; readonly frame: FireWeatherRenderFrame }
    | { readonly ok: false; readonly reason: 'NO_FIELD' | 'STALE_FIELD' | 'INVALID_FOCUS' | 'RENDER_FAILED'; readonly message: string };
  bindings(): readonly FireWeatherRenderBinding[];
  dispose(): void;
}

interface FireWeatherRenderService {
  bind(host: { readonly world: World; readonly assets: Pick<AssetRegistry, 'create' | 'release'> },
    field: Pick<FireWeatherSession, 'read' | 'sampleSource'>, seed: number): FireWeatherRenderSession;
}
```

- `focusMeters` 是当前实际玩家附近的确定性位置，同一重放相机与玩家轨迹使用同一 focus。`sync` 只写原生可视对象。实体 ID 用于捕获读回，保存和物质状态继续由 C/F 驱动。H 如需在雨停后立即去掉旧画面，应独立绘制返回 `changed: true` 的提交帧。
- 降雨数量来自权威 `rainRate`，倾斜来自同拍风速和风向。地表火显示每个 `present && burning && !waterCovered` 的格。场关闭、错版或异常时应用层应明确同步失败，避免继续把过期雨火当成权威结果。
- 有多个火源时使用各自稳定原生绑定。地表火无刚体且无碰撞。挂在可移动原件上的发射器另属 DY-04。
