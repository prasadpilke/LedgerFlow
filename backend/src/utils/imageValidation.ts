/** Checks that an uploaded picture really is one, by its content and not by its name. */

import crypto from 'node:crypto';
import { BadRequestError } from './errors.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ValidatedImage {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
  filename: string;
}

function isJpeg(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function isPng(buf: Buffer): boolean {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < sig.length) return false;
  return sig.every((byte, idx) => buf[idx] === byte);
}

function isWebp(buf: Buffer): boolean {
  return (
    buf.length >= 16 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

/** Drops EXIF and XMP chunks from a WebP buffer and rewrites the RIFF size. */
function stripWebpMetadata(buf: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const type = buf.toString('ascii', offset, offset + 4);
    const length = buf.readUInt32LE(offset + 4);
    const end = offset + 8 + length + (length % 2);
    if (end > buf.length) throw new BadRequestError('Corrupted WebP image data');
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = Buffer.from(buf.subarray(offset, end));
      // The extended header flags which metadata chunks follow: bit 3 is EXIF, bit 2 is XMP.
      if (type === 'VP8X') chunk[8] &= ~0x0c;
      chunks.push(chunk);
    }
    offset = end;
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.from(buf.subarray(0, 12));
  header.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([header, body]);
}

/**
 * Strips EXIF / comment / metadata segments from a JPEG buffer.
 */
function stripJpegExif(buf: Buffer): Buffer {
  const chunks: Buffer[] = [buf.subarray(0, 2)]; // SOI 0xFFD8
  let offset = 2;

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      // Unexpected framing; return remaining bytes safely
      chunks.push(buf.subarray(offset));
      break;
    }

    const marker = buf[offset + 1];
    // Start of Scan (0xDA) or EOI (0xD9): copy rest of image entropy stream verbatim
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buf.subarray(offset));
      break;
    }

    // Standalone markers without length
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      chunks.push(buf.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }

    const segmentLength = buf.readUInt16BE(offset + 2);
    const nextOffset = offset + 2 + segmentLength;
    if (nextOffset > buf.length || segmentLength < 2) {
      throw new BadRequestError('Corrupted JPEG image data');
    }

    // Strip APP1 (EXIF/XMP: 0xE1), APP2..APP15 (0xE2..0xEF), and COM (0xFE)
    const isMetadataMarker = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadataMarker) {
      chunks.push(buf.subarray(offset, nextOffset));
    }

    offset = nextOffset;
  }

  return Buffer.concat(chunks);
}

/**
 * Strips EXIF and textual metadata chunks from a PNG buffer.
 */
function stripPngMetadata(buf: Buffer): Buffer {
  const chunks: Buffer[] = [buf.subarray(0, 8)]; // PNG signature
  let offset = 8;
  const stripTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const totalChunkLength = 12 + length;

    if (offset + totalChunkLength > buf.length) {
      throw new BadRequestError('Corrupted PNG image data');
    }

    if (!stripTypes.has(type)) {
      chunks.push(buf.subarray(offset, offset + totalChunkLength));
    }

    offset += totalChunkLength;
    if (type === 'IEND') break;
  }

  return Buffer.concat(chunks);
}

export function validateAndSanitizeImage(
  rawBuffer: Buffer,
  options: { allowWebp?: boolean; maxBytes?: number } = {},
): ValidatedImage {
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  if (!rawBuffer || rawBuffer.length === 0) {
    throw new BadRequestError('Image file is empty');
  }

  if (rawBuffer.length > maxBytes) {
    throw new BadRequestError(
      `Image exceeds maximum allowed size of ${maxBytes / (1024 * 1024)} MB`,
    );
  }

  if (isJpeg(rawBuffer)) {
    return {
      buffer: stripJpegExif(rawBuffer),
      mimeType: 'image/jpeg',
      extension: 'jpg',
      filename: `${crypto.randomUUID()}.jpg`,
    };
  }

  if (isPng(rawBuffer)) {
    return {
      buffer: stripPngMetadata(rawBuffer),
      mimeType: 'image/png',
      extension: 'png',
      filename: `${crypto.randomUUID()}.png`,
    };
  }

  if (options.allowWebp && isWebp(rawBuffer)) {
    return {
      buffer: stripWebpMetadata(rawBuffer),
      mimeType: 'image/webp',
      extension: 'webp',
      filename: `${crypto.randomUUID()}.webp`,
    };
  }

  throw new BadRequestError(
    options.allowWebp
      ? 'Only PNG, JPG and WebP images are allowed'
      : 'Only JPEG and PNG image files are allowed',
  );
}

