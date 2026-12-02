import type { PixelChannel } from '../../src/capture/internal/episode.ts';

function checkPng(bytes: Uint8Array, width: number, height: number, channel: PixelChannel): void {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  const headerSize = 33;
  if (bytes.length <= headerSize || !signature.every((value, index) => bytes[index] === value)) {
    throw new Error('Missing PNG header or payload');
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452 ||
      data.getUint32(16) !== width || data.getUint32(20) !== height) {
    throw new Error('PNG dimensions disagree with frame metadata');
  }
  const depth = bytes[24];
  const color = bytes[25];
  const validFormat = channel === 'depth' ? depth === 16 && color === 0 :
    (depth === 8 || depth === 16) && (color === 2 || color === 6);
  if (!validFormat || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) {
    throw new Error('Unsupported pixel format for this PNG channel');
  }
  let offset = headerSize;
  let imageData = false;
  while (offset + 12 <= bytes.length) {
    const size = data.getUint32(offset);
    const type = data.getUint32(offset + 4);
    const end = offset + size + 12;
    if (end > bytes.length) break;
    if (type === 0x49444154 && size > 0) imageData = true;
    if (type === 0x49454e44 && size === 0 && end === bytes.length && imageData) return;
    offset = end;
  }
  throw new Error('Incomplete PNG image data');
}

function checkHalfFloatFlow(bytes: Uint8Array, width: number, height: number): void {
  if (bytes.length < 12) throw new Error('Missing EXR header');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(0, true) !== 20000630 || data.getUint32(4, true) !== 2) {
    throw new Error('Motion EXR must be single-part scanline format');
  }
  const decoder = new TextDecoder();
  const headerLimit = Math.min(bytes.length, 64 * 1024);
  const checkedWindows = new Set<string>();
  let foundChannels = false;
  let index = 8;
  function textField(limit: number): string {
    const terminator = bytes.indexOf(0, index);
    if (terminator < 0 || terminator >= limit) throw new Error('Invalid EXR header string');
    const value = decoder.decode(bytes.subarray(index, terminator));
    index = terminator + 1;
    return value;
  }
  while (index < headerLimit && bytes[index] !== 0) {
    const name = textField(headerLimit);
    const type = textField(headerLimit);
    if (index + 4 > headerLimit) throw new Error('Truncated EXR attribute');
    const size = data.getUint32(index, true);
    index += 4;
    const end = index + size;
    if (end > headerLimit) throw new Error('Truncated EXR attribute payload');

    if (name === 'channels') {
      if (type !== 'chlist' || foundChannels) throw new Error('Invalid EXR channel list');
      for (const expected of ['X', 'Y']) {
        if (textField(end) !== expected || index + 16 >= end || data.getInt32(index, true) !== 1 ||
            data.getInt32(index + 8, true) !== 1 || data.getInt32(index + 12, true) !== 1) {
          throw new Error('Motion EXR requires full-resolution half-float X and Y');
        }
        index += 16;
      }
      if (index + 1 !== end || bytes[index] !== 0) throw new Error('Unexpected EXR motion channels');
      foundChannels = true;
    }
    if (name === 'dataWindow' || name === 'displayWindow') {
      if (checkedWindows.has(name) || type !== 'box2i' || size !== 16 ||
          data.getInt32(index, true) !== 0 || data.getInt32(index + 4, true) !== 0 ||
          data.getInt32(index + 8, true) !== width - 1 || data.getInt32(index + 12, true) !== height - 1) {
        throw new Error('EXR window disagrees with frame metadata');
      }
      checkedWindows.add(name);
    }
    index = end;
  }
  if (!foundChannels || checkedWindows.size !== 2 || bytes[index] !== 0 || index + 1 >= bytes.length) {
    throw new Error('Incomplete EXR frame');
  }
}

export function checkMediaHeader(channel: PixelChannel, bytes: Uint8Array, width: number, height: number): void {
  if (channel === 'motionVector') checkHalfFloatFlow(bytes, width, height);
  else checkPng(bytes, width, height, channel);
}
