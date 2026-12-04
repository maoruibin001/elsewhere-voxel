import type { ReferenceImagesService } from '../../../contracts/services/reference-images.ts';
import { modeForReferenceImage } from './reference-image-mode.ts';
import { maxSourceBytes } from './reference-image-source.ts';

const maxReferences = 4;
type Prepared = { readonly blob: Blob; readonly url: string };
type Preparation = { readonly ok: true; readonly references: readonly Blob[] } | { readonly ok: false; readonly message: string };
interface SavedGroup {
  readonly blobs: readonly Blob[];
  readonly submitted: boolean;
  readonly retrySources: readonly File[];
  readonly pendingError?: string;
}

function button(label: string) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  return element;
}

export function connectReferenceImages(root: HTMLElement, form: HTMLFormElement) {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'image/png,image/jpeg,image/webp';
  picker.multiple = true;
  picker.hidden = true;
  const add = button('+');
  add.className = 'reference-image-add';
  add.title = '添加参考图';
  add.setAttribute('aria-label', add.title);
  const clear = button('清空参考图');
  const cancel = button('取消图片处理');
  const retry = button('重试图片处理');
  const status = document.createElement('output');
  status.setAttribute('aria-live', 'polite');
  const list = document.createElement('div');
  list.className = 'reference-image-list';
  const dialog = document.createElement('dialog');
  dialog.className = 'reference-image-preview';
  const preview = document.createElement('img');
  preview.style.maxWidth = 'min(100%, 82vw)';
  preview.style.maxHeight = '78vh';
  const close = button('关闭预览');
  dialog.append(preview, close);
  const actions = document.createElement('div');
  actions.className = 'reference-image-actions';
  actions.append(clear, cancel, retry, status, list);
  root.append(picker, add, actions, dialog);

  let images: Prepared[] = [];
  let lastSources: readonly File[] = [];
  let worker: Worker | undefined;
  let submitted = false;
  let failed = false;
  let disposed = false;
  let activeSlot = 'prairie';
  const parked = new Map<string, SavedGroup>();
  const listeners = new Set<() => void>();

  function withPreview(blob: Blob): Prepared { return { blob, url: URL.createObjectURL(blob) }; }

  function releaseGroup() {
    if (dialog.open) dialog.close();
    preview.removeAttribute('src');
    for (const image of images) URL.revokeObjectURL(image.url);
    images = [];
  }

  function refresh(message?: string) {
    add.disabled = worker !== undefined;
    clear.hidden = images.length === 0 && !worker && !failed;
    cancel.hidden = !worker;
    retry.hidden = !failed || lastSources.length === 0;
    status.textContent = message ?? (images.length ? `已添加 ${images.length} 张参考图。` : '');
    actions.hidden = !status.textContent && clear.hidden && cancel.hidden && retry.hidden;
    list.replaceChildren(...images.map(({ url }, index) => {
      const item = document.createElement('span');
      const show = button(`放大参考图 ${index + 1}`);
      const thumbnail = document.createElement('img');
      thumbnail.src = url;
      thumbnail.alt = '';
      thumbnail.width = 48;
      thumbnail.height = 48;
      show.replaceChildren(thumbnail);
      show.setAttribute('aria-label', `放大参考图 ${index + 1}`);
      show.addEventListener('click', () => {
        preview.src = url;
        preview.alt = `参考图 ${index + 1}`;
        dialog.showModal();
      });
      const remove = button(`移除参考图 ${index + 1}`);
      remove.disabled = worker !== undefined;
      remove.addEventListener('click', () => {
        const [removed] = images.splice(index, 1);
        URL.revokeObjectURL(removed.url);
        refresh();
      });
      item.append(show, remove);
      return item;
    }));
    for (const listener of listeners) listener();
  }

  function stopPreparation() {
    worker?.terminate();
    worker = undefined;
    lastSources = [];
    failed = false;
  }

  function prepare(files: readonly File[]) {
    if (!files.length || worker || disposed) return;
    const count = submitted ? 0 : images.length;
    if (files.length + count > maxReferences) {
      refresh('每组最多 4 张参考图，请减少选择数量。');
      return;
    }
    lastSources = files;
    if (files.some(file => file.size > maxSourceBytes)) {
      failed = true;
      refresh('单张原图片不能超过 20 MiB。');
      return;
    }
    let current: Worker;
    try {
      current = new Worker('/src/ui/chat/internal/reference-image-worker.js', { type: 'module' });
    } catch {
      failed = true;
      refresh('图片处理未能启动，请重试。');
      return;
    }
    worker = current;
    failed = false;
    const replacing = submitted;
    const finish = (result: Preparation) => {
      if (worker !== current) return;
      current.terminate();
      worker = undefined;
      if (!result.ok) {
        failed = true;
        refresh(result.message);
        return;
      }
      if (replacing) releaseGroup();
      images = [...images, ...result.references.map(withPreview)];
      submitted = false;
      lastSources = [];
      refresh();
    };
    current.onmessage = ({ data }: MessageEvent<Preparation>) => finish(data);
    current.onerror = () => finish({ ok: false, message: '图片处理失败，请重试。' });
    current.postMessage(files);
    refresh('正在处理参考图。');
  }

  add.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const files = Array.from(picker.files ?? []);
    picker.value = '';
    prepare(files);
  });
  clear.addEventListener('click', () => {
    stopPreparation();
    releaseGroup();
    submitted = false;
    refresh();
  });
  cancel.addEventListener('click', () => {
    stopPreparation();
    refresh('已取消图片处理。');
  });
  retry.addEventListener('click', () => prepare(lastSources));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) preview.removeAttribute('src'); });

  function paste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    prepare(files);
  }
  function dragOver(event: DragEvent) {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  }
  function drop(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    prepare(files);
  }
  const targets = form.contains(root) ? [form] : [form, root];
  for (const target of targets) {
    target.addEventListener('paste', paste);
    target.addEventListener('dragover', dragOver);
    target.addEventListener('drop', drop);
  }
  refresh();

  function switchSlot(slot: string) {
    if (disposed || !slot || slot === activeSlot) return;
    const pendingError = worker ? '图片处理已暂停。回到此存档槽后可以重试。'
      : failed ? status.textContent || '图片处理失败，请重试。' : undefined;
    if (images.length || pendingError) {
      parked.set(activeSlot, { blobs: images.map(({ blob }) => blob), submitted, retrySources: lastSources, pendingError });
    }
    stopPreparation();
    releaseGroup();
    activeSlot = slot;
    const saved = parked.get(slot);
    parked.delete(slot);
    images = saved?.blobs.map(withPreview) ?? [];
    submitted = saved?.submitted ?? false;
    lastSources = saved?.retrySources ?? [];
    failed = saved?.pendingError !== undefined;
    refresh(saved?.pendingError);
  }

  const service: ReferenceImagesService = {
    get blocked() { return worker !== undefined || failed; },
    read: () => images.map(({ blob }) => blob),
    markSubmitted() { submitted = images.length > 0; },
    modeFor: modeForReferenceImage,
    switchSlot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return { service, dispose() {
    disposed = true;
    stopPreparation();
    releaseGroup();
    parked.clear();
    listeners.clear();
    for (const target of targets) {
      target.removeEventListener('paste', paste);
      target.removeEventListener('dragover', dragOver);
      target.removeEventListener('drop', drop);
    }
    root.replaceChildren();
  } };
}
