export type RawStorageCommand =
  | { readonly op: 'open'; readonly file: FileSystemFileHandle }
  | { readonly op: 'write'; readonly chunks: readonly Uint8Array[] }
  | { readonly op: 'close' | 'abort' };

export type RawStorageReply = { readonly id: number; readonly error?: string };

const worker = globalThis as unknown as Pick<DedicatedWorkerGlobalScope, 'addEventListener' | 'postMessage'>;
let file: FileSystemSyncAccessHandle | undefined;
let position = 0;

worker.addEventListener('message', async (event: MessageEvent<RawStorageCommand & { readonly id: number }>) => {
  const command = event.data;
  try {
    if (command.op === 'open') {
      if (file) throw new Error('Raw capture file already open');
      file = await command.file.createSyncAccessHandle();
      position = 0;
    } else if (command.op === 'write') {
      if (!file) throw new Error('Raw capture file is closed');
      for (const chunk of command.chunks) {
        let offset = 0;
        while (offset < chunk.byteLength) {
          const count = file.write(chunk.subarray(offset), { at: position });
          if (count < 1) throw new Error('Raw capture OPFS write made no progress');
          position += count;
          offset += count;
        }
      }
    } else if (file) {
      try { if (command.op === 'close') file.flush(); }
      finally {
        file.close();
        file = undefined;
      }
    }
    worker.postMessage({ id: command.id } satisfies RawStorageReply);
  } catch (error) {
    worker.postMessage({ id: command.id, error: error instanceof Error ? error.message : String(error) } satisfies RawStorageReply);
  }
});
