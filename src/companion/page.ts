import { connectCompanion } from './internal/client.ts';

const form = document.querySelector<HTMLFormElement>('#companion-form');
const field = document.querySelector<HTMLInputElement>('#companion-command');
const status = document.querySelector<HTMLOutputElement>('#companion-status');
const version = document.querySelector<HTMLElement>('#companion-world');
const transcript = document.querySelector<HTMLElement>('#companion-messages');
const send = document.querySelector<HTMLButtonElement>('#companion-send');
const query = document.querySelector<HTMLButtonElement>('#companion-query');
const cancel = document.querySelector<HTMLButtonElement>('#companion-cancel');
const dismiss = document.querySelector<HTMLButtonElement>('#companion-dismiss');
const resolution = document.querySelector<HTMLOutputElement>('#companion-receipt');
const request = document.querySelector<HTMLElement>('#companion-request');

if (form && field && status && version && transcript && send && query && cancel && dismiss && resolution && request) {
  let transcriptKey = '';
  let lastRequestId: string | undefined;
  let lastSubmittedInput: string | undefined;
  const connection = connectCompanion(view => {
    const { snapshot, pending, receipt } = view;
    if (pending && !lastRequestId) {
      lastRequestId = pending.requestId;
      lastSubmittedInput = pending.input;
      field.value = pending.input;
    }
    status.textContent = view.connection === 'connected' ? '已连接主游戏。'
      : view.connection === 'waiting' ? '等待同源主游戏连接。' : '当前浏览器无法连接游戏会话。';
    version.textContent = snapshot ? `${snapshot.title} · 世界版本 ${snapshot.worldRevision}` : '';
    const key = snapshot ? JSON.stringify([snapshot.slot, snapshot.writerEpoch, snapshot.messages]) : '';
    if (key !== transcriptKey) {
      transcriptKey = key;
      const rows = snapshot?.messages.map(({ kind, text }) => {
        const row = document.createElement('li');
        row.dataset.kind = kind;
        row.textContent = text;
        return row;
      }) ?? [];
      transcript.replaceChildren(...rows);
      transcript.scrollTop = transcript.scrollHeight;
    }
    const sameSlot = Boolean(pending && snapshot?.slot === pending.scope.slot);
    const belongsHere = sameSlot && snapshot?.writerEpoch === pending?.scope.writerEpoch;
    send.disabled = !snapshot || Boolean(pending);
    query.hidden = !pending;
    query.disabled = !sameSlot;
    cancel.hidden = !belongsHere || receipt?.status !== 'pending';
    cancel.disabled = view.cancelling;
    dismiss.hidden = !pending || receipt?.status !== 'unknown';
    if (!pending && receipt && (receipt.status === 'committed' || receipt.status === 'answered' || receipt.status === 'clarification') &&
        field.value.trim() === lastSubmittedInput) field.value = '';
    resolution.textContent = view.cancelling ? '正在请求游戏取消。'
      : pending && !snapshot ? '连接中断，保留原请求编号。'
      : pending && !sameSlot ? '等待原存档槽重新连接。'
      : receipt?.message ?? '';
    resolution.dataset.status = receipt?.status ?? '';
    request.textContent = lastRequestId ? `请求编号 ${lastRequestId}` : '';
    request.hidden = !lastRequestId;
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const id = connection.submit(field.value);
    if (id) {
      lastRequestId = id;
      lastSubmittedInput = field.value.trim();
      request.textContent = `请求编号 ${id}`;
      request.hidden = false;
    }
  });
  query.addEventListener('click', () => { connection.query(); });
  cancel.addEventListener('click', () => { connection.cancel(); });
  dismiss.addEventListener('click', () => { connection.dismiss(); });
  window.addEventListener('pagehide', connection.close, { once: true });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}
