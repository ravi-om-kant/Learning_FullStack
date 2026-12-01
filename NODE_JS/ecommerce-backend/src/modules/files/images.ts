import sharp from 'sharp';

/**
 * Image checks and processing.
 *
 * 1. Magic bytes: the first bytes of the file must match a real JPEG, PNG or WebP.
 *    The file name and the Content-Type header from the client are ignored, because both are easy to fake.
 * 2. Re-encode to WebP. This removes EXIF metadata (including GPS location), rotates the image using its
 *    orientation tag, and drops anything that is not pixel data. It also keeps stored files small.
 */

export type ImageKind = 'jpeg' | 'png' | 'webp';

export function detectImageKind(buffer: Buffer): ImageKind | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(pngSignature)) {
    return 'png';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

export interface ProcessedImage {
  main: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

export async function processImage(buffer: Buffer): Promise<ProcessedImage> {
  // failOn 'error' rejects corrupt files. limitInputPixels stops decompression bombs (tiny files that expand to huge images).
  const source = sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 }).rotate();

  const main = await source
    .clone()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });

  const thumb = await source
    .clone()
    .resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer();

  return { main: main.data, thumb, width: main.info.width, height: main.info.height };
}
