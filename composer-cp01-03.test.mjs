import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * CP-01/02/03 独立夹具单测（integration 候选，0 真模型）：
 * 1. 验证 index.html 已从单行 <input id="command"> 升级为多行 <textarea id="command">，
 *    新增 #model-retry，同时保留 integration 原有 #command-route、#model-settings、#receipt-banner。
 * 2. 验证 game.css 对多行 #command、#command-form 顶部对齐与气泡换行/pending 样式完备。
 * 3. 验证 game.mjs 输入/聊天提交段：
 *    - Shift+Enter 换行不提交、IME 组合态 Enter 不误提交、普通 Enter 提交；
 *    - 提交同拍把原消息归入历史、清空编辑器与附件、立即创建同一个 MIMI 气泡回执并持续更新；
 *    - 下一草稿在请求期间可独立编辑；失败/超时/重试/取消/成功均不得覆盖新草稿。
 */
const root = resolve(import.meta.dirname);
const [html, css, gameJs, sceneJs] = await Promise.all([
  readFile(resolve(root, 'index.html'), 'utf8'),
  readFile(resolve(root, 'game.css'), 'utf8'),
  readFile(resolve(root, 'game.mjs'), 'utf8'),
  readFile(resolve(root, 'scene.mjs'), 'utf8'),
]);

// CP-01 & integration 入口保留
assert.doesNotMatch(html, /<input[^>]+id="command"/);
assert.match(html, /<textarea[^>]+id="command"[^>]*rows="1"/);
assert.doesNotMatch(html, /<textarea[^>]+id="command"[^>]*maxlength=/);
assert.match(html, /<button[^>]+id="model-retry"[^>]*hidden/);
assert.match(html, /<select[^>]+id="command-route"/);
assert.match(html, /<details[^>]+id="model-settings"/);
assert.match(html, /id="receipt-banner"/);

// R1: scene.mjs gameplay actor 对齐固定 SDK schema (Transform pos/quat/scale + MeshFilter assetHandle + world.set)
assert.match(sceneJs, /\{\s*component:\s*Transform,\s*data:\s*\{\s*pos:\s*\[\.\.\.item\.pos\],\s*quat,\s*scale:\s*\[\.\.\.item\.size\]\s*\}\s*\}/);
assert.match(sceneJs, /\{\s*component:\s*MeshFilter,\s*data:\s*\{\s*assetHandle:\s*unitBoxMesh\s*\}\s*\}/);
assert.match(sceneJs, /world\.set\(record\.entity,\s*Transform,\s*\{\s*pos:\s*\[\.\.\.item\.pos\],\s*quat,\s*scale:\s*\[\.\.\.item\.size\]\s*\}\)\.unwrap\(\)/);
assert.match(sceneJs, /world\.set\(record\.entity,\s*MeshRenderer,\s*\{\s*materials:\s*\[gameplayColorMaterial\(item\.colorKey\)\]\s*\}\)\.unwrap\(\)/);
assert.doesNotMatch(sceneJs, /\{\s*pos:\s*\[\.\.\.item\.pos\],\s*rot,/);
assert.doesNotMatch(sceneJs, /tf\.rot\[/);
assert.doesNotMatch(sceneJs, /MeshFilter,\s*data:\s*\{\s*mesh:\s*unitBoxMesh/);

// CP-01/02: game.css 支持多行 textarea、顶部对齐与气泡换行
assert.match(css, /\.messages p\s*\{[^}]*white-space:\s*pre-wrap;/);
assert.match(css, /\.messages p\[data-reply-state="pending"\]/);
assert.match(css, /#command-form\s*\{[^}]*align-items:\s*flex-start;/);
assert.match(css, /#command\s*\{[^}]*max-height:\s*120px;[^}]*resize:\s*none;/);

// CP-01/02/03 & R1 140 上限预校验: game.mjs 关键逻辑静态契约验证
assert.match(gameJs, /const MAX_STANDARD_COMMAND_LENGTH = 140;/);
assert.match(gameJs, /const MAX_SURFACE_COMMAND_LENGTH = 480;/);
assert.match(gameJs, /if \(input\.length > maxCommandLength\)/);
assert.ok(
  gameJs.indexOf('if (input.length > maxCommandLength)') < gameJs.indexOf('clearComposerEditor();'),
  '140/480 length check must run before clearing editor and attachments',
);
assert.match(gameJs, /field\.disabled\s*=\s*!ui\.sceneReady;/,
  'the editor waits for the first real frame and remains editable during later turns');
assert.match(gameJs, /if \(event\.shiftKey\) return;/);
assert.match(gameJs, /if \(event\.isComposing \|\| composingCommand \|\| event\.keyCode === 229\)/);
assert.match(gameJs, /clearComposerEditor\(\);\s*\n\s*clearComposerAttachments\(\);/);
assert.match(gameJs, /(?:replyBubble|replyRow)\.dataset\.replyState\s*=\s*'pending';/);
assert.match(gameJs, /(?:replyBubble\.dataset\.turnId\s*=\s*requestId;|replyRow\.dataset\.turnId\s*=\s*turnId;)/);
assert.match(gameJs, /if \(origin !== 'companion' && document\.activeElement !== field\)/);
assert.match(gameJs, /modelRetry\?\.addEventListener\('click'/);
// 确保 submit 异步回调路径中不再覆写 field.value 或调用 markSubmitted
assert.doesNotMatch(gameJs, /if \(origin !== 'companion'\) \{\s*\n\s*field\.value = '';/);
assert.doesNotMatch(gameJs, /referenceImages\.markSubmitted\(\)/);
assert.doesNotMatch(gameJs, /timedOutDraft/);

console.log('composer-cp01-03 integration static contract checks passed');
