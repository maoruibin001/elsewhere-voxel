# E1-01 · 本地短指令解析服务

涉及 BL-01 的本地造屋入口，也供后续的 BL-08、QS-03 路由扩展参考。当前 H 的草原入口有四类可确定的本地指令。E1 已提取相同词法行为并复用现有 `ModelCommand`。请 C 为现有调用收敛一份兼容契约。

建议在 `src/contracts/services/router.ts` 发布 `RouterService`，服务 ID `router@1`。第一版入口为 `parseLocal(text: string): ModelCommand | null`，同步返回本地词法结果。`null` 交给调用方显示相应反馈。玩家所选路由由入口处理，世界的目标、位置、可执行性和写入由现有提交链处理。

架构第 4 节的 `ParserRules` 建议为 `RegistryToken<string, ParserRule>`，规则形状为 `parse(phrase: string): ModelCommand | null`。路由器统一做 NFKC 归一化及当前草原空白和标点处理，再按注册表既有的键排序读取规则，取第一个非空结果。初始仅注册 `prairie` 一条规则。后续重叠规则及带世界语境的澄清需要单独定案。

C 冻结后由 E1 注册 token 和草原规则，再交 H 装配。替换点为 `game.mjs` 当前显式快道的 `interpret(input)` 调用。普通入口回归需涵盖选定 Codex 路由、玩家反馈和已提交结果的存档。
