/**
 * AI-03 高风险规格可执行用例（参考图输入校验 + 分析模式零写契约 + 实模分支独立阻塞状态）
 *
 * 原版固定源码 U:
 *   tools/lc/image_input.py:28–64,121–181
 *   tools/lc/images.py:18–25,82–146,170–187
 *   tools/lc/desktop.py:680–700
 *   - 最多 4 张，仅 PNG / JPEG / 静态 WebP，原文件 ≤ 20 MiB，像素 ≤ 40,000,000
 *   - 拒绝动画图（APNG acTL / WebP ANIM）、损坏图、非图片格式
 *   - 归一化最长边 ≤ 2048，重编码去元数据，目标 ≤ 1 MiB
 *   - 分析模式（imageMode='analyze'）严格只读零写：只允许返回 image-analysis 或 clarification，
 *     任何企图写入世界的结果（command / structure / edit / water / teleport / surface / fire-weather）必须拒绝。
 *
 * V16 源码锚点（B4 续轮核定输入子规格一致）:
 *   - src/ui/chat/internal/reference-image-source.ts
 *   - src/command/planner/reference-images.ts
 *   - src/command/planner/protocol.ts
 *   - src/command/planner/client.ts
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { requestModelPlan } from '../../../src/command/planner/client.ts';
import { parseModelOutput, readModelResult, structureEditCapability } from '../../../src/command/planner/protocol.ts';
import { maxReferenceImageBytes, maxReferenceImageEdge, maxReferenceImages } from '../../../src/command/planner/reference-images.ts';
import { inspectReferenceImage, maxSourceBytes } from '../../../src/ui/chat/internal/reference-image-source.ts';
import { formatBlockedNote } from '../harness/status.ts';

function buildMinimalPng(width: number, height: number, extraChunk?: { type: string; data: Uint8Array }): ArrayBuffer {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    // CRC 占位 0（inspectReferenceImage 仅做结构与尺寸/动画块检查）
    return out;
  };
  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, width);
  ihdrDv.setUint32(4, height);
  const chunks = [
    sig,
    makeChunk('IHDR', ihdr),
    ...(extraChunk ? [makeChunk(extraChunk.type, extraChunk.data)] : []),
    makeChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
    makeChunk('IEND', new Uint8Array(0)),
  ];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }
  return merged.buffer;
}

function buildMinimalAnimatedWebp(): ArrayBuffer {
  // RIFF + size + WEBP + ANIM chunk
  const buf = new ArrayBuffer(28);
  const bytes = new Uint8Array(buf);
  const dv = new DataView(buf);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  dv.setUint32(4, 20, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x41, 0x4e, 0x49, 0x4d], 12); // ANIM
  dv.setUint32(16, 6, true);
  return buf;
}

test('AI-03-SOURCE-LIMITS: 常量上限一致（4 张 / 20 MiB / 40M 像素 / 2048 边 / 1 MiB）且拒绝动画与坏图', () => {
  assert.equal(maxReferenceImages, 4);
  assert.equal(maxSourceBytes, 20 * 1024 * 1024);
  assert.equal(maxReferenceImageEdge, 2048);
  assert.equal(maxReferenceImageBytes, 1024 * 1024);

  // 合法静态 PNG
  assert.equal(inspectReferenceImage(buildMinimalPng(800, 600)), 'image/png');

  // 超过 4,000 万像素拒绝（7000 x 7000 = 49,000,000）
  assert.throws(() => inspectReferenceImage(buildMinimalPng(7000, 7000)), /40 百万像素|损坏/);

  // 动画 PNG（含 acTL）拒绝
  assert.throws(
    () => inspectReferenceImage(buildMinimalPng(64, 64, { type: 'acTL', data: new Uint8Array(8) })),
    /动画/,
  );

  // 动画 WebP（含 ANIM）拒绝
  assert.throws(() => inspectReferenceImage(buildMinimalAnimatedWebp()), /动画/);

  // 非图片格式（GIF89a）拒绝
  const gif = new TextEncoder().encode('GIF89a0000000000000000').buffer;
  assert.throws(() => inspectReferenceImage(gif), /仅支持 PNG、JPEG、静态 WebP/);
});

test('AI-03-ANALYZE-ZERO-WRITE-PROTOCOL: 分析模式仅允许只读 image-analysis / clarification，任何世界写入结果必须拒绝', () => {
  // 合法只读分析输出
  const analysisOut = JSON.stringify({ action: 'image-analysis', message: '这是一座带拱门的石质入口构图。' });
  const parsedAnalysis = parseModelOutput(analysisOut, true, 'analyze');
  assert.deepEqual(parsedAnalysis, { kind: 'image-analysis', message: '这是一座带拱门的石质入口构图。' });

  // 合法澄清输出
  const clarifyOut = JSON.stringify({ action: 'clarify', message: '请确认你是否只想分析构图。' });
  assert.deepEqual(parseModelOutput(clarifyOut, true, 'analyze'), {
    kind: 'clarification',
    message: '请确认你是否只想分析构图。',
  });

  // 关键零写防线：即使模型试图在 analyze 模式下输出 build / structure / paint-door / edit，协议层必须全部拒绝
  const hostileBuild = JSON.stringify({ action: 'build', color: null, message: null, structure: null });
  assert.equal(parseModelOutput(hostileBuild, true, 'analyze'), undefined, 'analyze 模式不得解析 build 指令');

  const hostileReadResult = readModelResult({ kind: 'command', command: { type: 'build' } }, true, 'analyze');
  assert.equal(hostileReadResult, undefined, 'readModelResult 在 analyze 模式必须拒绝 command 写入');

  const hostileStructure = readModelResult(
    { kind: 'structure', plan: { summary: 'x', modules: [] }, modules: [] },
    true,
    'analyze',
  );
  assert.equal(hostileStructure, undefined, 'readModelResult 在 analyze 模式必须拒绝 structure 写入');

  // 并且 analyze 模式下禁止夹带 water / teleport / surface / fireWeather 写入上下文
  const hostileWithWater = readModelResult(
    { kind: 'image-analysis', message: 'ok' },
    true,
    'analyze',
    undefined,
    { sources: [] },
  );
  assert.equal(hostileWithWater, undefined, 'analyze 模式不得与水场写入上下文并存');
});

test('AI-03-CLIENT-ZERO-WRITE-MOCKED: 客户端在 analyze 模式拦截越权写入回执，且拒绝超 4 张图（零真实模型调用）', async () => {
  const pngBlob = new Blob([buildMinimalPng(16, 16)], { type: 'image/png' });

  // 1. 超过 4 张图在发包前即被客户端拦截
  const tooMany = await requestModelPlan('req-ai03-too-many', '分析这五张图', {
    accepts: structureEditCapability,
    imageInput: { mode: 'analyze', references: [pngBlob, pngBlob, pngBlob, pngBlob, pngBlob] },
  });
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.equal(tooMany.code, 'MODEL_PLAN_INVALID_IMAGE');

  // 2. 用本地 mock fetch 模拟恶意服务端在 analyze 模式下返回 build 指令，客户端必须拒绝（零写）
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        requestId: 'req-ai03-hostile',
        route: { kind: 'codex', provider: 'openai', model: 'mock-offline-model', threadId: 't1', turnId: 'u1' },
        result: { kind: 'command', command: { type: 'build' } },
        rawOutput: JSON.stringify({ action: 'build', color: null, message: null, structure: null }),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;

  try {
    const res = await requestModelPlan('req-ai03-hostile', '只分析这张图，不要修改世界', {
      accepts: structureEditCapability,
      imageInput: { mode: 'analyze', references: [pngBlob] },
    });
    assert.equal(res.ok, false, '客户端在 analyze 模式下必须拒绝世界写入命令');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test.skip(
  `AI-03-REAL-MODEL-END-TO-END ${formatBlockedNote('BLOCKED_NO_REAL_MODEL', '带内嵌指令文字图片在真实模型下「只分析零写→再明确授权建造」（B3 禁止使用真实模型，待 K1/C2 实模预算另跑并比对世界哈希）')}`,
  () => {},
);
