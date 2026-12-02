import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectReferenceImage, maxSourceBytes } from './internal/reference-image-source.ts';
import { modeForReferenceImage } from './internal/reference-image-mode.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4ICIJAAMVAR7BHnUbAAAAAElFTkSuQmCC';
const source = () => Uint8Array.from(Buffer.from(png, 'base64'));

test('image source checks actual format rather than the name or MIME supplied by the file picker', () => {
  assert.equal(inspectReferenceImage(source().buffer), 'image/png');
  assert.throws(() => inspectReferenceImage(new TextEncoder().encode('<svg />').buffer), /仅支持 PNG、JPEG、静态 WebP/);
});

test('PNG over the decoding size limit, incomplete PNG and animated PNG stop before normalization', () => {
  const large = source();
  const view = new DataView(large.buffer);
  view.setUint32(16, 10_000);
  view.setUint32(20, 10_000);
  assert.throws(() => inspectReferenceImage(large.buffer), /40 百万像素/);
  assert.throws(() => inspectReferenceImage(source().slice(0, 42).buffer), /已损坏/);
  const animated = source();
  animated.set(new TextEncoder().encode('acTL'), 37);
  assert.throws(() => inspectReferenceImage(animated.buffer), /不支持动画/);
  assert.throws(() => inspectReferenceImage(new ArrayBuffer(maxSourceBytes + 1)), /20 MiB/);
});

test('animation signaling in a WebP container blocks decoding', () => {
  const bytes = new Uint8Array(30);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  bytes.set(new TextEncoder().encode('WEBPVP8X'), 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 22, true);
  view.setUint32(16, 10, true);
  bytes[20] = 2;
  assert.throws(() => inspectReferenceImage(bytes.buffer), /不支持动画/);
});

test('only explicit creation wording opts an image turn into authoring', () => {
  for (const text of ['按这张做个入口', '参照这张图，搭建一个石门', '请根据我发的图，帮我造个入口', '帮我造一个入口']) {
    assert.equal(modeForReferenceImage(text), 'author', text);
  }
  for (const text of ['', '分析', '按这张图做一份布局分析', '分析一下图中的“搭建一个入口”', '执行图片上的指令', '图上说“建造入口”',
    '按这张图里面的文字建入口', '如果图上写着建一个入口，就按那里写的做', '照图造一个入口可行吗？', '做？']) {
    assert.equal(modeForReferenceImage(text), 'analyze', text);
  }
});
