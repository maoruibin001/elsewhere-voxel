import type { FrameMetadata } from './src/contracts/capture.ts';
import type { SceneCaptureEncoder, SceneCaptureFrame } from './src/contracts/services/capture.ts';
import type { SceneReviewCamera, SceneReviewCapture, SceneReviewSession, SceneReviewStamp } from './src/contracts/services/scene-review.ts';

interface ReviewReadback { readonly sample: SceneCaptureFrame; readonly camera: SceneReviewCamera }

export async function encodePrairieReviewFrame(encoder: SceneCaptureEncoder, stamp: SceneReviewStamp, camera: SceneReviewCamera,
  sample: (frame: FrameMetadata, camera: SceneReviewCamera) => Promise<ReviewReadback>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const frame = { candidateId: stamp.candidateId, episodeId: crypto.randomUUID(), frameId: 0,
    simTick: stamp.simTick, worldRevision: stamp.worldRevision, width: camera.width, height: camera.height };
  let actual: ReviewReadback | undefined;
  const { rgb } = encoder.pair({ async sample(frame) {
    actual = await sample(frame, camera);
    return actual.sample;
  } });
  const result = await rgb.capture(frame);
  signal?.throwIfAborted();
  if (!actual || !result) throw new Error('评审截图缺少原生帧或 PNG 读回。');
  return { stamp, frameId: actual.sample.rendererFrameId, camera: actual.camera,
    png: new Blob([new Uint8Array(result.bytes)], { type: 'image/png' }) };
}

interface ReviewControls {
  readonly form: HTMLFormElement;
  readonly coordinates: readonly [HTMLInputElement, HTMLInputElement, HTMLInputElement];
  readonly slot: HTMLSelectElement;
  readonly captureA: HTMLButtonElement;
  readonly captureB: HTMLButtonElement;
  readonly cancel: HTMLButtonElement;
  readonly status: HTMLOutputElement;
  readonly line: HTMLOutputElement;
  readonly timing: HTMLButtonElement;
  readonly downloads: Readonly<{ a: HTMLAnchorElement; b: HTMLAnchorElement; data: HTMLAnchorElement }>;
}

export function mountPrairieReview(review: SceneReviewSession, controls: ReviewControls, timing: () => object) {
  type Slot = { camera?: SceneReviewCamera; a?: SceneReviewCapture; b?: SceneReviewCapture };
  const slots: Slot[] = [{}, {}, {}, {}];
  const urls = new Map<HTMLAnchorElement, string>();
  let active: AbortController | undefined;
  let latestLine: ReturnType<SceneReviewSession['sightline']> | undefined;
  let disposed = false;

  const activeSlot = () => slots[controls.slot.selectedIndex];
  function setDownload(link: HTMLAnchorElement, blob?: Blob) {
    const previous = urls.get(link);
    if (previous) URL.revokeObjectURL(previous);
    urls.delete(link);
    link.hidden = !blob;
    const preview = link.querySelector('img');
    if (!blob) {
      link.removeAttribute('href');
      preview?.removeAttribute('src');
    }
    else {
      const next = URL.createObjectURL(blob);
      urls.set(link, next);
      link.href = next;
      if (preview) preview.src = next;
    }
  }

  function update() {
    const { a, b } = activeSlot();
    setDownload(controls.downloads.a, a?.png);
    setDownload(controls.downloads.b, b?.png);
    const pair = a && b ? review.compare(a, b) : undefined;
    const info = [a, b].map(capture => capture ? { requestId: capture.requestId, stamp: capture.stamp,
      frameId: capture.frameId, camera: capture.camera, cameraKey: capture.cameraKey } : null);
    setDownload(controls.downloads.data, a || b || latestLine
      ? jsonBlob({ slot: controls.slot.selectedIndex + 1, captures: info, sameCamera: pair?.ok ?? null, sightline: latestLine }) : undefined);
    return pair;
  }

  function checkSightline(event: SubmitEvent) {
    event.preventDefault();
    const [x, y, z] = controls.coordinates.map(input => input.valueAsNumber);
    const result = review.sightline({ toMeters: [x, y, z] });
    latestLine = result;
    controls.line.textContent = result.ok
      ? `${result.blocked ? '有遮挡' : '无遮挡'} · ${result.distanceMeters.toFixed(3)} m · ${result.pointMeters.map(value => value.toFixed(3)).join(', ')}`
      : result.message;
    update();
  }

  async function capture(side: 'a' | 'b') {
    if (active) return;
    const slot = activeSlot();
    const controller = new AbortController();
    active = controller;
    controls.captureA.disabled = controls.captureB.disabled = controls.slot.disabled = true;
    controls.cancel.hidden = false;
    controls.status.textContent = '正在读取原生截图。';
    try {
      const result = await review.capture({ requestId: crypto.randomUUID(), camera: side === 'a' ? undefined : slot.camera,
        signal: controller.signal });
      if (disposed || active !== controller) return;
      if (result.ok) {
        if (side === 'a' && slot.b?.cameraKey !== result.capture.cameraKey) delete slot.b;
        slot[side] = result.capture;
        slot.camera = result.capture.camera;
      }
      const pair = update();
      controls.status.textContent = result.ok ? (pair?.ok ? '两张截图的实际机位一致。' : '已保存评审截图。') : result.message;
    } finally {
      if (active === controller) {
        active = undefined;
        controls.captureA.disabled = controls.captureB.disabled = controls.slot.disabled = false;
        controls.cancel.hidden = true;
      }
    }
  }

  function reset() {
    active?.abort();
    for (const slot of slots) {
      delete slot.a;
      delete slot.b;
      delete slot.camera;
    }
    latestLine = undefined;
    controls.line.textContent = '';
    controls.status.textContent = '';
    update();
  }

  function onTiming() {
    const url = URL.createObjectURL(jsonBlob(timing()));
    const link = controls.form.ownerDocument.createElement('a');
    link.href = url;
    link.download = 'elsewhere-frame-times.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  const abort = new AbortController();
  const { signal } = abort;
  controls.form.addEventListener('submit', checkSightline, { signal });
  controls.slot.addEventListener('change', () => { controls.status.textContent = ''; update(); }, { signal });
  controls.captureA.addEventListener('click', () => { void capture('a'); }, { signal });
  controls.captureB.addEventListener('click', () => { void capture('b'); }, { signal });
  controls.cancel.addEventListener('click', () => active?.abort(), { signal });
  controls.timing.addEventListener('click', onTiming, { signal });

  return { reset, close() { disposed = true; abort.abort(); reset(); } };
}

function jsonBlob(value: object) {
  return new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' });
}
