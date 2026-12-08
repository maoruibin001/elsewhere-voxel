状态：进行中（已完成基线核对与最小架构定型，正在开发三条可见闭环）｜基线 SHA：0e94d881886be1e172a85133db95f347e78d19ea

## 当前实质进展
- 已核对保留 `wo/H` 启动修复 `0e94d881886be1e172a85133db95f347e78d19ea` 与 `integration` `5090876`，端口 `29343` 保持不动。
- 已定位三条可见缺口根因：
  1. `scene.mjs` 角色使用单一方柱 `box(0.38, 0.88, 0.32)`，且 `DirectionalLight` 未开启 `castShadow: true`、`environment-render.ts` 更新灯光时未保留阴影字段；
  2. `server/mimi-sidecar/output-format.ts` 与 `src/command/planner/protocol.ts` 将结构材质锁死为单一 `stone` 且仅允许静态矩形建筑，导致 `gpt-6-luna` 对「生成一个小马」返回澄清；同时 `game.mjs` 每模块 `180 tick` 施工等待会放大多部件时延；
  3. 缺少开放式造物的本地朝向/贴地/避障候选搜索、无落点拒绝分支，以及可推动道具（如长椅）的 Rapier 动态刚体同步与接触推动链路。
- 正在直接编码落地：12 部件可动体素人形 + 真实级联日照阴影、MIMI Codex 开放式多材质组合造物（静态实体/镂空拱门/可推动道具/行为澄清与无落点失败分支）+ 同一事务网格/碰撞/存档及独立端口 Chrome 实测。
