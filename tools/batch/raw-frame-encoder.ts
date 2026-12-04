import type { RawEpisodeIdMap, RawFrameIndex } from '../../src/capture/raw-episode-format.ts';
import {
  encodeDepthPng, encodeDisplayRgbPng, encodeTemporalMotionExr, encodeVisibleSurfaceIdPngs, encodeVisibleSurfaceNormalPng,
  type VisibleSurfaceInput,
} from './channel-encoders.ts';

const json = (value: unknown) => Buffer.from(JSON.stringify(value) + '\n', 'utf8');

export function encodeRawFrameChannels(frame: RawFrameIndex, bytes: readonly Uint8Array[], idMap: RawEpisodeIdMap, motionCompression: 'none' | 'zip') {
  const { camera, projectionMatrix, bindings } = frame;
  const { width, height } = camera;
  const [rgb, depth, temporal, visible, recordBytes] = bytes.map(view => Buffer.from(view.buffer, view.byteOffset, view.byteLength));
  const records = new Uint32Array(recordBytes.byteLength / 4);
  for (let i = 0; i < records.length; i++) records[i] = recordBytes.readUInt32LE(i * 4);
  const metres = Buffer.alloc(width * height * 4);
  let covered = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const deviceZ = depth.readFloatLE(y * frame.depth.bytesPerRow + x * 4);
      const visibleAddress = visible.readUInt32LE(y * frame.visible.bytesPerRow + x * 16);
      const depthWord = temporal.readUInt16LE(y * frame.temporal.bytesPerRow + x * 8 + 4);
      const temporalCovered = (depthWord & 0x8000) === 0 || depthWord === 0x8000;
      if (!Number.isFinite(deviceZ) || deviceZ < 0 || deviceZ > 1 ||
          (deviceZ > 0) !== (visibleAddress > 0) || (deviceZ > 0) !== temporalCovered) {
        throw new Error(`Raw depth, TemporalV1 and visible coverage disagree at (${x}, ${y})`);
      }
      if (deviceZ > 0) {
        covered++;
        metres.writeFloatLE(projectionMatrix[14] / (deviceZ + projectionMatrix[10]), (y * width + x) * 4);
      }
    }
  }

  const input: VisibleSurfaceInput = { frame: camera,
    observation: { domain: 'visible-surface', metadata: frame.visible, bytes: visible, records } };
  const identities = new Map<number, (typeof bindings.entries)[number]>();
  for (const entry of bindings.entries) {
    if (!Number.isInteger(entry.entityKey) || entry.entityKey < 0 || entry.entityKey > 0xffffffff || identities.has(entry.entityKey)) {
      throw new Error('Invalid raw entity binding');
    }
    if (entry.draws) {
      const drawIds = new Set<number>();
      for (const draw of entry.draws) {
        if (!Number.isInteger(draw.drawItemIndex) || draw.drawItemIndex < 0 || draw.drawItemIndex > 0xffffffff ||
            drawIds.has(draw.drawItemIndex)) throw new Error('Invalid or duplicate raw draw binding');
        drawIds.add(draw.drawItemIndex);
      }
    }
    identities.set(entry.entityKey, entry);
  }
  const ids = encodeVisibleSurfaceIdPngs(input, {
    frame: bindings.frame, receipt: bindings.receipt,
    resolveIds(surface) {
      if (surface.instanceOrdinal !== 0 || surface.instanceGeneration !== 0) return undefined;
      const binding = identities.get(surface.entityKey);
      if (!binding?.draws) return binding?.ids;
      const draw = binding.draws.find(entry => entry.drawItemIndex === surface.drawItemIndex);
      if (!draw) throw new Error(`Unmapped visible draw ${surface.drawItemIndex} on entity ${surface.entityKey}`);
      return { instance: binding.ids.instance, part: draw.part, semantic: draw.semantic };
    },
  }, idMap);
  return {
    covered,
    outputs: {
      'rgb.png': encodeDisplayRgbPng(rgb, { width, height, bytesPerRow: frame.rgb.bytesPerRow, bgra: frame.rgb.format.startsWith('bgra') }),
      'depth.png': encodeDepthPng(metres, camera),
      'normal.png': encodeVisibleSurfaceNormalPng(input),
      'instanceId.png': ids.instanceId,
      'partId.png': ids.partId,
      'semanticId.png': ids.semanticId,
      'motionVector.exr': encodeTemporalMotionExr(temporal, frame.temporal, { compression: motionCompression }),
      'camera.jsonl': json({ ...camera, renderer: frame.receipt }),
    },
  };
}
