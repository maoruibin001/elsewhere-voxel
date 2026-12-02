import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectReferenceImage, maxSourceBytes } from './internal/reference-image-source.ts';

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
