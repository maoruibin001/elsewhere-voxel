export const maxReferenceImages = 4;
export const maxReferenceImageBytes = 1024 * 1024;
export const maxReferenceImageEdge = 2048;

export type ReferenceImageMime = 'image/png' | 'image/jpeg';

export function isReferenceImageMime(type: string): type is ReferenceImageMime {
  return type === 'image/png' || type === 'image/jpeg';
}

export function isReferenceImageBlob(value: unknown): value is Blob {
  return value instanceof Blob && isReferenceImageMime(value.type) && value.size > 0 && value.size <= maxReferenceImageBytes;
}
