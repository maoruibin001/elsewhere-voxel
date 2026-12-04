# K0-A2 R3 修复与验收自检报告

- **固定 V16 基线**：`d85256827169d3d94e91296aeed10276f79b841f`
- **前序补丁 SHA-256（未覆盖）**：
  - R1：`2f0ea29ef7508e12271664ac324b39c6534069e599296d3cc05a2578e284578d`
  - R2 累计：`01bb7436a777b889aa3ac8fb13a3ecc1ce6203a489369528153c6f87e655f1bd`
- **主交付（相对 V16 累计补丁，直接替代 R1/R2，不可叠在 R1/R2 之上）**：
  - 路径：`k0-a-metrics/patches/A2-codex-version-guard-R3.patch`
  - SHA-256：`ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865`
- **对照交付（相对 R2 增量补丁，仅用于 `V16 + R2` 之上叠加或审阅 R3 最小变更）**：
  - 路径：`k0-a-metrics/patches/A2-codex-version-guard-R3-over-R2.patch`
  - SHA-256：`256178d3fd139e92cdf61ea320359cdfc7eeeb5af8ef55435630cd8573b5cf80`
- **同树等价性实测**：在两份全新 `git archive d85256827169d3d94e91296aeed10276f79b841f` 隔离副本中，路径 A 直接应用 `A2-codex-version-guard-R3.patch`，路径 B 依次应用 `A2-codex-version-guard-R2.patch` 与 `A2-codex-version-guard-R3-over-R2.patch`，`diff -ru -x .git` 退出码 `0`（逐字节完全一致）。
- **与 A3 R1 兼容实测**：在 `V16 + A2 R3` 树上执行 `git apply --check A3-rpc-wire-recorder-R1.patch`（`b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06`），退出码 `0`。
- **真实模型调用次数**：`0`（无凭证读取，未改主工作树源码、固定 SDK、原版或 29354）。

## 一、三条追加反例根因与修复

1. **拒绝替代版本（显式 0.174.0 + 伪装同版握手）**：
   - `config.ts` 新增严格校验：`EW_MIMI_CODEX_PINNED_VERSION` 若提供则必须严格等于 `PINNED_CODEX_CLI_VERSION`（`0.173.0`），否则配置阶段直接抛出 `MODEL_PLAN_BAD_CONFIG`（HTTP 503，0 探针、0 回合）。
   - `version-guard.ts` 中 `readPinnedVersionFromManifest`、`assertCodexCliVersion`、`assertInitializeUserAgentVersion` 均收紧为严格匹配 `PINNED_CODEX_CLI_VERSION`（`0.173.0`），即使手动构造对象绕过 `readCodexConfig` 也无法运行替代版本。
2. **拒绝替代归档及清单自报 SHA-256**：
   - `version-guard.ts` 中 `readPinnedVersionFromManifest` 与 `verifySchemaArchiveSha256` 严格校验 `PINNED_CODEX_SCHEMA_SHA256`（`0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675`）；`config.ts` 不再允许清单自报摘要覆盖期望摘要。
3. **拒绝空归档/仅版本清单（诊断配置不具备付费请求资格）**：
   - `PinnedEnvironmentManifest` 将 `codexSchemaArchive` 与 `codexSchemaSha256` 改为必填字段；挂载 `EW_MIMI_ENV_MANIFEST` 但缺少 `codexSchemaArchive`、为空字符串或缺少/失配 `codexSchemaSha256` 时直接以 `MODEL_PLAN_BAD_CONFIG`（HTTP 503）拒绝，使 `GET /api/model-plan/status` 返回 `{ configured: false, code: 'MODEL_PLAN_BAD_CONFIG' }`、`GET /api/model-plan/status?models=1` 与 `POST /api/model-plan` 均返回 HTTP 503（0 探针、0 回合）。
   - 同时完整只读 `0400` 清单配对真实冻结归档（`0400`，SHA-256 `0c5e174a...`）照常返回 HTTP 200（1 探针、1 合成回合）；不挂载清单的常规启动与既有 R1/R2 用例全部保留。

## 二、启用实际付费的标准构建归档安装命令（无隐含环境）

禁止将固定版本或归档摘要退化为可覆盖环境变量常量。在启用实际付费的标准构建/安装阶段，应以显式命令把已登记的固定协议归档与只读清单随候选一并安装到目标发布目录，并在启动时显式指向该清单：

```bash
# 1. 核验候选基线与真实协议归档摘要（必须精确匹配 0c5e174a...）
echo "0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675  H/acceptance/baseline/2026-12-05-d852568/identity/codex-app-server-0.173.0-schema.tar.gz" | shasum -a 256 -c -

# 2. 将固定协议归档与只读清单随候选安装到发布目录（权限 0400）
install -d -m 0755 "$RELEASE_DIR/identity"
install -m 0400 H/acceptance/baseline/2026-12-05-d852568/identity/codex-app-server-0.173.0-schema.tar.gz "$RELEASE_DIR/identity/codex-app-server-0.173.0-schema.tar.gz"
cat > "$RELEASE_DIR/identity/env-manifest.json" <<'EOF'
{
  "codexCliVersion": "0.173.0",
  "codexSchemaArchive": "codex-app-server-0.173.0-schema.tar.gz",
  "codexSchemaSha256": "0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675"
}
EOF
chmod 0400 "$RELEASE_DIR/identity/env-manifest.json"

# 3. 启动 sidecar 时显式传入 EW_MIMI_ENV_MANIFEST="$RELEASE_DIR/identity/env-manifest.json"
```

## 三、前后真实退出码与复现指令

| 检查项 | 修复前（V16 + A2 R2）退出码 | 修复后（V16 + A2 R3）退出码 | 说明 |
| --- | --- | --- | --- |
| `verify-a2-r3.mjs`（三条反例 + 只读完整清单真实归档正例） | `1`（3 失败 / 1 通过） | `0`（4/4 通过） | 三条反例均由 200/1 turn 转为 503 `MODEL_PLAN_BAD_CONFIG` / 0 探针 / 0 回合 |
| `tsc --noEmit` | `0` | `0` | 0 类型错误 |
| `version-guard.test.ts` + `claude-stream-json.test.ts` | — | `0`（15/15 通过） | 保留 R1/R2 回归并新增 R3 回归 |
| 累计与增量同树等价性 (`diff -ru -x .git`) | — | `0` | 逐字节一致 |
| `git apply --check A3-rpc-wire-recorder-R1.patch` | `0` | `0` | A3 R1 保持洁净叠加 |

### 独立复现指令

```bash
# 在独立 /private/tmp 干净 V16 副本中应用 A2 R3 累计补丁
git apply --check H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch
git apply H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch

# 类型检查与单测（Node v24.14.1 环境）
./node_modules/.bin/tsc --noEmit
node --test --test-reporter=tap server/mimi-sidecar/version-guard.test.ts server/mimi-sidecar/handler.test.ts server/mimi-sidecar/claude-stream-json.test.ts
node H/.runtime-cache/expert-v2-gemini-a2-r3/verify-a2-r3.mjs . H/acceptance/baseline/2026-12-05-d852568/identity/codex-app-server-0.173.0-schema.tar.gz
```
