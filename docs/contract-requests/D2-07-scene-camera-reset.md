# D2-07 · 关卡发布时复位角色相机

W-02 的宿主在成功发布目标关卡会话时换入目标出生位姿和默认跟随镜头。旧场景可能正在 F6 全景，持有尚未消费的按键、拖动和滚轮输入。

请 C 在 `src/contracts/services/player-camera.ts` 的 `PlayerCameraService` 追加以下方法。契约先于提供方合入时可暂用可选签名。启用关卡切换的宿主需要已提供该方法。

```ts
/** Resets the view and live player controls at the successful fixed admit boundary of a scene switch. */
resetForScene(): void;
```

宿主先用目标场景自己的默认跟随相机预热，成功后在 W 的固定 `admit` 发布回调中复位并绑定目标。在旧场景仍可继续的失败或取消路径里保留它的相机。D2 复位回角色模式、恢复下次全景的 90° 缩放初值，并清除待消费的 F6、滚轮、角色键鼠及跨模式按键屏蔽。当前暂停设置与固定 tick 继续由宿主管理。复位不推进模拟或调用角色运动。浏览器宿主清除拖拽状态，并忽略持续按住旧场景按键产生的自动重复事件。新按下的键才激活目标场景。

进入同一地图的不同存档槽，或之后返回同一槽，都从其出生位姿和默认跟随开始。世界存档不记录每槽镜头姿态。已经完成的输入 episode 仍按自身初态和输入日志重放。W-02 的 live 发布与头、存档、场景交换保持同一边界。当前单场 episode 的输入格式不包含切关事件。

原版 Web 的关卡菜单在 `kernel/web/app.js:329` 清空旧 `state.cam` 后请求目标，`app.js:106` 用新关卡响应中的 `camera` 初始化镜头。UE 草原的 `project/Source/ProjectLC/PrairieView.h:19` 在新 actor 实例以非全景初始化。尚无原版跨本地存档槽保持 F6 位姿的证据。
