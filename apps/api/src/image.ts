import { crc32, inflate } from 'node:zlib';
import { promisify } from 'node:util';

const decompress = promisify(inflate);

export const imageUploadLimit = 8 * 1024 * 1024;
export type ImageMime = 'image/png' | 'image/jpeg';
export const isImageMime = (value: unknown): value is ImageMime => value === 'image/png' || value === 'image/jpeg';
const sizeAllowed = (width: number, height: number) =>
  width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 16_000_000;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const validDepths: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
};

async function isPng(bytes: Buffer): Promise<boolean> {
  if (!bytes.subarray(0, 8).equals(pngSignature)) return false;
  let offset = 8, chunks = 0, image = 0, endedData = false, palette = false, color = -1;
  let width = 0, height = 0, depth = 0, interlace = false;
  const data: Buffer[] = [];
  while (offset + 12 <= bytes.length && ++chunks <= 2048) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + length + 12;
    if (end > bytes.length) return false;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return false;
    if (chunks === 1) {
      if (type !== 'IHDR' || length !== 13 || !sizeAllowed(bytes.readUInt32BE(offset + 8), bytes.readUInt32BE(offset + 12))) return false;
      width = bytes.readUInt32BE(offset + 8);
      height = bytes.readUInt32BE(offset + 12);
      depth = bytes[offset + 16];
      color = bytes[offset + 17];
      interlace = bytes[offset + 20] === 1;
      if (!validDepths[color]?.includes(bytes[offset + 16]) || bytes[offset + 18] !== 0 ||
        bytes[offset + 19] !== 0 || bytes[offset + 20] > 1) return false;
    } else if (type === 'IDAT') {
      if (endedData || (color === 3 && !palette)) return false;
      image += length;
      data.push(bytes.subarray(offset + 8, end - 4));
    } else if (type === 'IEND') {
      if (image === 0 || length !== 0 || end !== bytes.length) return false;
      const channels = [1, 0, 3, 1, 2, 0, 4][color];
      const passes = interlace
        ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
        : [[0, 0, 1, 1]];
      const rows = passes.flatMap(([x, y, dx, dy]) => {
        if (x >= width || y >= height) return [];
        return [{ stride: 1 + Math.ceil(Math.ceil((width - x) / dx) * channels * depth / 8),
          count: Math.ceil((height - y) / dy) }];
      });
      const expected = rows.reduce((total, row) => total + row.stride * row.count, 0);
      if (expected > 64 * 1024 * 1024) return false;
      try {
        const decoded = await decompress(Buffer.concat(data, image), { maxOutputLength: expected });
        if (decoded.length !== expected) return false;
        let cursor = 0;
        for (const { count, stride } of rows) {
          for (let i = 0; i < count; i++, cursor += stride) if (decoded[cursor] > 4) return false;
        }
        return true;
      } catch {
        return false;
      }
    } else if (type === 'PLTE') {
      if (palette || image || length < 3 || length > 768 || length % 3 || color === 0 || color === 4) return false;
      palette = true;
    } else {
      // Reject unknown critical chunks and animation (not a single source image).
      if (/^[A-Z]/.test(type) || ['acTL', 'fcTL', 'fdAT'].includes(type)) return false;
      if (image) endedData = true;
    }
    offset = end;
  }
  return false;
}

function isJpeg(bytes: Buffer): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2, frame = false, scan = false, entropy = false, scans = 0, markers = 0;
  while (offset < bytes.length && ++markers <= 4096) {
    if (entropy) {
      offset = bytes.indexOf(0xff, offset);
      if (offset === -1) return false;
    } else if (bytes[offset] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const type = bytes[offset++];
    if (entropy && (type === 0 || (type >= 0xd0 && type <= 0xd7))) { markers--; continue; }
    entropy = false;
    if (type === 0xd9) return frame && scan && offset === bytes.length;
    if (!type || type === 0xd8 || type === 1 || (type >= 0xd0 && type <= 0xd7) || offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if (type === 0xc0 || type === 0xc1 || type === 0xc2) {
      if (frame || length < 11 || bytes[offset + 2] !== 8 ||
        !sizeAllowed(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3))) return false;
      const components = bytes[offset + 7];
      if (![1, 3, 4].includes(components) || length !== 8 + 3 * components) return false;
      frame = true;
    } else if (type === 0xda) {
      if (!frame || ++scans > 32 || length < 8 || length !== 6 + 2 * bytes[offset + 2]) return false;
      scan = true;
      entropy = true;
    }
    offset += length;
  }
  return false;
}

export async function sniffImage(bytes: Uint8Array): Promise<ImageMime | undefined> {
  if (bytes.byteLength > imageUploadLimit) return undefined;
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (await isPng(buffer)) return 'image/png';
  if (isJpeg(buffer)) return 'image/jpeg';
}
