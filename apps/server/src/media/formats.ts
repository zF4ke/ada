import { extname } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { MediaError, mediaPolicy } from './http.ts';

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function pngMetadata(bytes: Buffer) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature) || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(8) !== 13) throw new MediaError('invalid_response', 'The image response is not a complete PNG.', true);
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > mediaPolicy.maximumImagePixels) throw new MediaError('invalid_response', 'The image dimensions exceed the supported PNG budget.', true);
  const depth = bytes[24]!, color = bytes[25]!, interlace = bytes[28]!;
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color];
  const depths = ({ 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] } as Record<number, number[]>)[color];
  if (!channels || !depths?.includes(depth) || bytes[26] !== 0 || bytes[27] !== 0 || interlace > 1) throw new MediaError('invalid_response', 'The PNG uses an invalid pixel format.', true);
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const rows = passes.map(([x, y, dx, dy]) => ({ count: Math.max(0, Math.ceil((height - y!) / dy!)), length: Math.max(0, Math.ceil((width - x!) / dx!)) * channels * depth })).filter(row => row.count && row.length).map(row => ({ ...row, length: Math.ceil(row.length / 8) + 1 }));
  const expected = rows.reduce((sum, row) => sum + row.count * row.length, 0);
  if (expected > mediaPolicy.decodedImageBytes) throw new MediaError('invalid_response', 'The decoded PNG exceeds the supported byte budget.', true);
  const compressed: Buffer[] = [];
  let offset = 8, data = false, ended = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    if (offset + 12 + length > bytes.length) break;
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) throw new MediaError('invalid_response', 'The image response contains a corrupt PNG chunk.', true);
    if (type === 'IDAT' && length) { data = true; compressed.push(bytes.subarray(offset + 8, offset + 8 + length)); }
    offset += length + 12;
    if (type === 'IEND') { ended = length === 0 && offset === bytes.length; break; }
  }
  if (!data || !ended) throw new MediaError('invalid_response', 'The provider returned a truncated PNG.', true);
  let pixels: Buffer;
  try { pixels = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected }); }
  catch { throw new MediaError('invalid_response', 'The PNG contains invalid compressed pixel data.', true); }
  if (pixels.length !== expected) throw new MediaError('invalid_response', 'The PNG pixel data has an incorrect length.', true);
  let rowOffset = 0;
  for (const row of rows) for (let index = 0; index < row.count; index++) {
    if (pixels[rowOffset]! > 4) throw new MediaError('invalid_response', 'The PNG contains an invalid row filter.', true);
    rowOffset += row.length;
  }
  return { width, height };
}
export function wavMetadata(bytes: Buffer) {
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE' || bytes.readUInt32LE(4) + 8 !== bytes.length) throw new MediaError('invalid_response', 'The speech response is not a complete WAV file.', true);
  let offset = 12, byteRate = 0, dataBytes = 0;
  while (offset + 8 <= bytes.length) {
    const kind = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4); offset += 8;
    if (offset + size > bytes.length) throw new MediaError('invalid_response', 'The speech WAV contains a truncated chunk.', true);
    if (kind === 'fmt ' && size >= 16) byteRate = bytes.readUInt32LE(offset + 8);
    if (kind === 'data') dataBytes += size;
    offset += size + size % 2;
  }
  if (!byteRate || !dataBytes || offset !== bytes.length) throw new MediaError('invalid_response', 'The speech WAV has no readable audio data.', true);
  return { durationSeconds: dataBytes / byteRate };
}
export function completeWav(bytes: Buffer) {
  // Streaming WAV encoders use unknown lengths. Resolve only those sentinels after a complete HTTP body.
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') return bytes;
  if (bytes.readUInt32LE(4) !== 0xffffffff) return bytes;
  const completed = Buffer.from(bytes); let offset = 12;
  while (offset + 8 <= completed.length) {
    const kind = completed.toString('ascii', offset, offset + 4), size = completed.readUInt32LE(offset + 4);
    if (kind === 'data' && size === 0xffffffff) { completed.writeUInt32LE(completed.length - offset - 8, offset + 4); break; }
    offset += 8 + size + size % 2;
  }
  completed.writeUInt32LE(completed.length - 8, 4);
  return completed;
}
export function uploadType(path: string, bytes: Buffer, image = false) {
  if (image) {
    if (bytes.subarray(0, 8).equals(pngSignature)) { pngMetadata(bytes); return 'image/png'; }
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    throw new Error('Use a verified PNG, JPEG or WebP image.');
  }
  const extension = extname(path).toLowerCase();
  if (extension === '.wav') { wavMetadata(bytes); return 'audio/wav'; }
  if (extension === '.flac' && bytes.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac';
  if (extension === '.ogg' && bytes.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  if (extension === '.webm' && bytes.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]))) return 'audio/webm';
  if (['.m4a', '.mp4'].includes(extension) && bytes.toString('ascii', 4, 8) === 'ftyp') return extension === '.mp4' ? 'video/mp4' : 'audio/mp4';
  if (['.mp3', '.mpga', '.mpeg'].includes(extension) && (bytes.toString('ascii', 0, 3) === 'ID3' || bytes[0] === 255 && ((bytes[1] ?? 0) & 224) === 224)) return 'audio/mpeg';
  throw new Error('Use WAV, MP3, M4A, MP4, FLAC, OGG or WebM audio with a matching filename and file header.');
}
