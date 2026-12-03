# F-02 · 火源与天气的固定步契约

适用 FX-03、FX-04。原版 `LCPrairieField.cpp` 的单个火源使用圆内 25×25、四邻接的地表网格。每格的传播条件是抵达距离不超过源的已运行时间乘以沿风修正后的速度，风系数限在 0.25～3。雨量达到 0.65 或同一点存在高于火格地面的活动水层时，火格即时不可见。停雨后重新从保留的源龄求解。原版的降雨视觉有风向，但点读回不包含累积土壤湿度。原件附着火焰独立，不登记为地表火源。

## 请求 C 冻结的接口

`src/contracts/services/fire-weather.ts` 的 `FireWeatherService` token 由 F 提供。下列字段是 H、D3、I 首轮必需的读写边界。

- `WeatherState { rainRate: number; windSpeedMetersPerSecond: number; windYawDegrees: number }`。范围依次为 [0,1]、[0,50]、[-360,360]，更新接受可选字段并与上一次已提交值合并。Yaw 0 和 90 分别吹向 +X 和 +Z，Y 向上。停止已关闭的雨是无变化，不重新设定风，C 事务不新增版本或撤销项。
- `FireSource { id: string; originMeters: Vec3; radiusMeters: number; depthMeters: number; speedMetersPerSecond: number }`。范围采用原版 1～100 米、0.05～15 米、0.05～50 米，默认依次 8、1、3。存档槽内最多 32 个。H 用当前授权的脚底或地标和真实地表校验定位，模型不得自报持久 ID 或坐标。原版 `set` 的同 ID 替换从零龄重新开始，未知 ID 的 `remove` 明确拒绝。
- `FireTerrainSeed { groundMeters: Float64Array; present: Uint8Array }`。每源 625 个 X-fastest 地表样本，中心是第 312 项，无地表的样本 present 为 0。格点 X、Z 为源水平坐标加整数偏移乘 `radiusMeters/12`。台面数据由 H 从实际地形取得，不读取 UI/网格色值；单元变更由当前源影响范围筛选。C 不持久化这两列派生地形。
- `FireSourceChange` 区分 `{kind:'set',source,terrain}`、`{kind:'remove',id}`、`{kind:'terrain',id,terrain}`，最后一种保留源龄。一次 `FireWeatherChange { expectedRevision, worldRevision, weather?: Partial<WeatherState>, sources?: readonly FireSourceChange[] }` 表示已持久事务的独立投影。空批可同步一笔无关世界版本，不触发地表扫描。
- `FireWeatherService.open(config, archive?)` 打开单个槽位运行会话，`config` 含 `worldRevision`、可选气象、初始源和 `readWaterSurface(xMeters,zMeters): number`。缺失水层用 `-Infinity` 表示，H 绑定现有水场的复用读取。固定 `sim` 中水场先于火，结果在 `admit` 接受世界版本并于下一步应用。会话暴露 `prepare(change)` 冷验证、`publish(candidate,simTick)` 固定接纳、`read()` 冷权威摘要、`sampleSource(id,cellX,cellZ,out)`、`sampleAt(xMeters,yMeters,zMeters,out)` 和 `exportState()`。格采样返回 `simTick/worldRevision/xMeters/zMeters/groundMeters/present/burning/waterCovered`，查询只写调用方提供的目标；点采样含天气和脚底水深。
- `FireWeatherArchive { schemaVersion:1; worldRevision; localTick; ages: readonly {id:string; ageTicks:number}[] }`。只有已求解的状态可导出。C 负责把天气及火源规格写入权威存档和撤销，把运行快照绑定到检查点/episode。恢复按同一水场当前截面重算火格，F 不发明墙钟补算。新旧档无火/天气时保持原有默认。
- 独立正式预算请求 `F-fire-weather.tickMs` p95 ≤ 5 ms、240 样本（32 个源、每源 25×25 格，包含风和复用水探针）。当 C 同时登记预算与场景时，H 再把此场景加入正式合流。

F 可以先用私有核心实现确定性传播与读回。普通入口、真实模型许可、持久事务和可见原生绘制按正式候选另验。
