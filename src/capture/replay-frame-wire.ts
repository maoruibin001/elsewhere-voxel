import {
  indexRawFrame, rawAttachmentLimit, rawMetadataLimit, rawRecordsLimit,
  type RawEpisodeFrame, type RawFrameIndex, type RawMaterialPreparationReceipt, type RawStructurePreparationReceipt,
} from './raw-episode-format.ts';

const headerBytes = 4;
export const maxReplayFrameBytes = headerBytes + rawMetadataLimit + 4 * rawAttachmentLimit + rawRecordsLimit;

interface ReplayPreparations {
  readonly structurePreparationFrames?: readonly RawStructurePreparationReceipt[];
  readonly materialPreparationFrames?: readonly RawMaterialPreparationReceipt[];
}

export type ReplayRawFrame = RawEpisodeFrame & ReplayPreparations;

export function packReplayFrame(frame: ReplayRawFrame): Blob {
  const records = new Uint8Array(frame.visible.records.buffer, frame.visible.records.byteOffset, frame.visible.records.byteLength);
  const payloads = [frame.rgb.bytes, frame.depth.bytes, frame.temporal.bytes, frame.visible.bytes, records];
  const lengths = payloads.map(bytes => bytes.byteLength);
  const { structurePreparationFrames, materialPreparationFrames } = frame;
  const metadata = new TextEncoder().encode(JSON.stringify({ index: indexRawFrame(frame), lengths, structurePreparationFrames, materialPreparationFrames }));
  const header = new Uint8Array(headerBytes);
  new DataView(header.buffer).setUint32(0, metadata.byteLength, true);
  if (metadata.byteLength > rawMetadataLimit || payloads.some(bytes => !(bytes.buffer instanceof ArrayBuffer))) {
    throw new Error('Raw replay frame does not have a valid transferable wire layout');
  }
  return new Blob([header, metadata, ...payloads as Uint8Array<ArrayBuffer>[]]);
}

export function unpackReplayFrame(bytes: Uint8Array): ReplayRawFrame {
  if (bytes.byteLength < headerBytes || bytes.byteLength > maxReplayFrameBytes) throw new Error('Invalid raw replay frame size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metaLength = view.getUint32(0, true);
  let offset = headerBytes + metaLength;
  if (metaLength === 0 || metaLength > rawMetadataLimit || offset > bytes.byteLength) throw new Error('Invalid raw replay frame header');
  const { index, lengths, structurePreparationFrames, materialPreparationFrames } =
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(headerBytes, offset))) as
      { index: RawFrameIndex; lengths: number[] } & ReplayPreparations;
  if (!index || !Array.isArray(lengths) || lengths.length !== 5 || lengths.some((length, i) =>
      !Number.isSafeInteger(length) || length < (i === 4 ? 0 : 1) || length > (i === 4 ? rawRecordsLimit : rawAttachmentLimit)) ||
      lengths[4] % 64 !== 0 || offset + lengths.reduce((sum, length) => sum + length, 0) !== bytes.byteLength) {
    throw new Error('Invalid raw replay frame attachment lengths');
  }
  if (structurePreparationFrames !== undefined && !Array.isArray(structurePreparationFrames)) throw new Error('Invalid structure preparation receipt list');
  if (materialPreparationFrames !== undefined && !Array.isArray(materialPreparationFrames)) throw new Error('Invalid material preparation receipt list');
  const [rgb, depth, temporal, visible] = lengths.slice(0, 4).map(length => {
    const payload = bytes.subarray(offset, offset + length);
    offset += length;
    return payload;
  });
  const records = new Uint32Array(lengths[4] / 4);
  for (let at = 0; at < records.length; at++) records[at] = view.getUint32(offset + at * 4, true);
  return { camera: index.camera, receipt: index.receipt, projectionMatrix: index.projectionMatrix, bindings: index.bindings,
    rgb: { metadata: index.rgb, bytes: rgb, colorSpace: index.colorSpace }, depth: { metadata: index.depth, bytes: depth },
    temporal: { metadata: index.temporal, bytes: temporal }, visible: { metadata: index.visible, bytes: visible, records },
    ...(structurePreparationFrames ? { structurePreparationFrames } : {}),
    ...(materialPreparationFrames ? { materialPreparationFrames } : {}) };
}
