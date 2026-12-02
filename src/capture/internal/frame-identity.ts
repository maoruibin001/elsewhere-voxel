import type { FrameMetadata } from '../../contracts/capture.ts';

export const frameFields = ['candidateId', 'episodeId', 'frameId', 'simTick', 'worldRevision', 'width', 'height'] as const;

export function frameMismatch(expected: FrameMetadata, actual: FrameMetadata) {
  return frameFields.find(field => expected[field] !== actual[field]);
}
