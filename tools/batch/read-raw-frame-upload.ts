import type { IncomingMessage } from 'node:http';
import { unpackReplayFrame, type ReplayRawFrame } from '../../src/capture/replay-frame-wire.ts';

export async function readBoundedUpload(req: IncomingMessage, limit: number): Promise<Buffer> {
  const declared = req.headers['content-length'];
  const length = Number(declared);
  if (!Number.isSafeInteger(length) || length < 1 || length > limit || req.headers['transfer-encoding']) {
    throw new Error('Invalid upload length');
  }
  const body = Buffer.allocUnsafe(length);
  let offset = 0;
  for await (const chunk of req) {
    if (!Buffer.isBuffer(chunk) || offset + chunk.byteLength > length) throw new Error('Upload exceeds the declared length');
    chunk.copy(body, offset);
    offset += chunk.byteLength;
  }
  if (offset !== length) throw new Error('Truncated upload');
  return body;
}

export async function readRawFrameUpload(req: IncomingMessage, limit: number): Promise<ReplayRawFrame> {
  return unpackReplayFrame(await readBoundedUpload(req, limit));
}
