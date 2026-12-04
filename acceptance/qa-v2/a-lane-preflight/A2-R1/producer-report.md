# K0-A2 R1 修复与验收自检报告

- **固定基线**：`d85256827169d3d94e91296aeed10276f79b841f`
- **原被验 A2 补丁 SHA-256**：`c89be162548386a71d1dd125f8f576270f2eb66dc21efb4f5713d1495e68de57`（未覆盖）
- **新候选 R1 补丁**：`k0-a-metrics/patches/A2-codex-version-guard-R1.patch`
- **新候选 R1 补丁 SHA-256**：`2f0ea29ef7508e12271664ac324b39c6534069e599296d3cc05a2578e284578d`
- **真实模型调用次数**：`0`（全程合成假可执行文件与内存/只读夹具；未读取凭证、留出题、玩家存档；未触碰 H 产品代码、固定 SDK、原版、并行 A 补丁或端口 29354）

## 一、三条真实验收反例修复说明

1. **反例 1（标准无 pin 环境变量启动、CLI 为 `0.174.0` 时绕过守卫）**
   - **根因**：原补丁在 `config.ts` 中仅在设置了 `EW_MIMI_CODEX_PINNED_VERSION` 或 `EW_MIMI_ENV_MANIFEST` 时才写入 `pinnedCodexVersion`，且 `codex.ts` 用 `if (config.pinnedCodexVersion)` 条件跳过探针与握手校验。
   - **修复**：`CodexConfig.pinnedCodexVersion` 改为必填 `string`，`readCodexConfig(env)` 默认钉死 `PINNED_CODEX_CLI_VERSION`（`'0.173.0'`）；显式提供空串/非法值（如 `""`、`"0.173.0.1"`、`"0.173.0+dirty"`）直接以 `MODEL_PLAN_BAD_CONFIG` (503) 失败；`withCodexProtocol` 无条件在 `spawn` app-server 之前执行 `assertCodexCliVersion`，并在 `initialize` 返回后无条件执行 `assertInitializeUserAgentVersion`（即使绕过 `readCodexConfig` 手工传入空 `pinnedCodexVersion` 也 fail-closed 拒绝）。

2. **反例 2（CLI `--version` 报告 `0.173.0.1`，`initialize` 报告精确 `0.173.0`）**
   - **根因**：原 `version-guard.ts` 使用未锚定正则 `/\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/`，因 `.` 属于非词字符，`\b` 在 `0.173.0` 与 `.1` 之间成立，导致 `0.173.0.1` 被截断误判为 `0.173.0`。
   - **修复**：新增严格整行锚定解析 `parseCodexCliVersion`（仅接受单行且完整版本 token 必须通过锚定三段 SemVer 校验 `SEMVER_EXACT_RE`，再与期望版本做精确字符串相等），拒绝四段版本 `0.173.0.1`、构建后缀 `+dirty`、非标准后缀 `_patch`、多 token 或多行输出；在 `app-server` 启动前即返回 503 `MODEL_PLAN_CLI_VERSION_MISMATCH`，假 CLI 回合数 `0`。

3. **反例 3（CLI 报告精确 `0.173.0`，`initialize` `userAgent` 独立报告 `0.173.0.1`）**
   - **修复**：新增严格 token 级解析 `parseInitializeUserAgentVersion`，提取完整非分隔符版本 token（含 `codex*/<token>`、`codex-cli <token>`、首产品 `<product>/<token>` 或裸 `<token>`；若存在多个 `codex*` token 则要求全部合法且一致），绝不截断 `.1`、`+build`、`-rc.1` 或非标准后缀；在 `initialized`/`account/read`/`model/list`/`thread/start`/`turn/start` 之前即拒绝，假 CLI 回合数 `0`。

## 二、484 份协议 Schema 资产绑定与真实 SHA-256 校验

- **资产**：`codex-app-server-0.173.0-schema.tar.gz`（实测内含 `484` 份 JSON schema 文件，实测真实 SHA-256 为 `0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675`）。
- **代码绑定与校验**：`version-guard.ts` 导出 `PINNED_CODEX_SCHEMA_ARCHIVE`、`PINNED_CODEX_SCHEMA_SHA256`、`PINNED_CODEX_SCHEMA_FILE_COUNT = 484` 与 `verifySchemaArchiveSha256()`，对磁盘上的真实压缩包字节计算 SHA-256；当配置了 `EW_MIMI_CODEX_SCHEMA_ARCHIVE` 或 `EW_MIMI_ENV_MANIFEST` 中指向的 `codexSchemaArchive` 存在时，在 `readCodexConfig` 阶段即做真实字节摘要校验，缺失或篡改时以 `MODEL_PLAN_BAD_CONFIG` (503) 拒绝启动。
- 已在独立副本中实测调用 `verifySchemaArchiveSha256` 校验真实 `codex-app-server-0.173.0-schema.tar.gz`，返回 `verified: true`。

## 三、补丁基线与 A3 / A6 适用顺序

1. **基线**：干净检出 `d85256827169d3d94e91296aeed10276f79b841f`。
2. **第 1 步（替代原 A2）**：应用 `A2-codex-version-guard-R1.patch`（直接替代原 `A2-codex-version-guard.patch`，**不可**叠在原 A2 之上）。已实测 `git apply --check` 与 `git apply` 在干净基线上零冲突通过。
3. **第 2 步（A3）**：再应用 `A3-rpc-wire-recorder.patch`（或其 R1 修订版）。实测现有 `A3-rpc-wire-recorder.patch`（`2f8fddf4...`）因基于原 A2 生成，在 `server/mimi-sidecar/codex.ts:156`（原 `if (config.pinnedCodexVersion)`）与 `server/mimi-sidecar/config.ts:16`（原 `pinnedCodexVersion?: string;`）两处上下文需做小幅 rebase 对齐 A2-R1。
4. **第 3 步（A6）**：在 `A2-R1 + A3` 之后再应用 `A6-persistent-ledger.patch`（`cd966430...`），因为 A6 在 `codex.ts` 与 `config.ts` 中依赖 A2 与 A3 的上下文。

## 四、测试与旧契约验证结果

- `server/mimi-sidecar/version-guard.test.ts`：**9/9 PASS**（含 3 条验收反例、精确 `0.173.0` 正例、只读 `EW_MIMI_CODEX_HOME` 与只读 `models=1` 目录模式、CLI 非零退出码/缺版本/前后缀负例、真实 schema SHA-256 篡改拒绝、空 pin fail-closed；全部负例假 CLI 实际回合数为 `0`）。
- `server/mimi-sidecar/claude-stream-json.test.ts`：**1/1 PASS**。
- `server/mimi-sidecar/handler.test.ts`：已同步更新 `fakeCodex` 夹具以响应 `--version`（`codex-cli 0.173.0`）与 `initialize` `userAgent`（`codex-cli/0.173.0 (fixture)`），确保旧契约在默认开启版本守卫后保持兼容；其中不依赖本地端口监听的 4 项用例已在本沙盒通过（55 项 `127.0.0.1` 回环监听用例因本无网沙盒 `listen EPERM` 限制，可由独立 QA 在允许 loopback 环境下直接执行全量验证）。
