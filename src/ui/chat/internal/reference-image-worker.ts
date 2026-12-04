/// <reference lib="webworker" />
import { inspectReferenceImage, maxSourceBytes } from './reference-image-source.ts';

const maxEdge = 2_048;
const maxEncodedBytes = 1024 * 1024;
const worker = self as unknown as DedicatedWorkerGlobalScope;

async function prepare(source: Blob): Promise<Blob> {
  if (source.size > maxSourceBytes) throw new Error('单张原图片不能超过 20 MiB。');
  const bytes = await source.arrayBuffer();
  const mime = inspectReferenceImage(bytes);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }), { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('图片处理失败，请重新添加。');
    function paint() {
      if (!context) return;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    paint();
    let encoded = await canvas.convertToBlob({ type: 'image/png' });
    if (encoded.size > maxEncodedBytes) encoded = await canvas.convertToBlob({ type: 'image/jpeg', quality: .85 });
    while (encoded.size > maxEncodedBytes && Math.max(canvas.width, canvas.height) > 1) {
      canvas.width = Math.max(1, Math.floor(canvas.width * .8));
      canvas.height = Math.max(1, Math.floor(canvas.height * .8));
      paint();
      encoded = await canvas.convertToBlob({ type: 'image/jpeg', quality: .8 });
    }
    if (encoded.size > maxEncodedBytes) throw new Error('图片无法压缩至 1 MiB，请裁剪后重试。');
    return encoded;
  } finally {
    bitmap.close();
  }
}

worker.onmessage = async ({ data }: MessageEvent<readonly Blob[]>) => {
  try {
    const references: Blob[] = [];
    for (const blob of data) references.push(await prepare(blob));
    worker.postMessage({ ok: true, references });
  } catch (error) {
    const message = error instanceof Error && !(error instanceof DOMException) ? error.message : '图片已损坏，无法解码。';
    worker.postMessage({ ok: false, message });
  }
};
