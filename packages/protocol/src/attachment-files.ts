import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, lstat, rename, rm } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { maxAttachmentBytes, type Attachment, type AttachmentInput } from './attachments.ts';

export async function readAttachment(path: string): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > maxAttachmentBytes) throw new Error('Choose a file up to 20 MB. Folders cannot be attached.');
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) break;
      offset += result.bytesRead;
    }
    const after = await file.stat();
    if (offset !== bytes.length || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('The file changed while being attached. Try again.');
    return bytes;
  } finally { await file.close(); }
}

export function attachmentMediaType(bytes: Buffer, name: string) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) return 'image/gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (/^\.(txt|md|csv|json|log|xml|html|css|js|ts|tsx|jsx|py|yaml|yml|toml|ini|sql|sh)$/i.test(extname(name))) return 'text/plain';
  return 'application/octet-stream';
}

/** Copies owner-selected bytes so moving the original cannot break an offline message. */
export class Attachments {
  constructor(private readonly directory: string) {}
  async stage(input: AttachmentInput): Promise<Attachment> {
    if (!input || typeof input.name !== 'string' || (typeof input.path !== 'string' && !(input.data instanceof Uint8Array))) throw new Error('Could not read this attachment.');
    if (input.data && input.data.byteLength > maxAttachmentBytes) throw new Error('Choose a file up to 20 MB.');
    const bytes = input.path ? await readAttachment(input.path) : Buffer.from(input.data!);
    const name = basename(input.name).replace(/[\x00-\x1f]/g, '').slice(0, 255) || 'Attachment';
    const hash = createHash('sha256').update(bytes).digest('hex');
    const id = randomUUID(), directory = join(this.directory, hash.slice(0, 2)), path = join(directory, hash);
    await mkdir(directory, { recursive: true });
    if ((await lstat(this.directory)).isSymbolicLink() || (await lstat(directory)).isSymbolicLink()) throw new Error('Attachment storage cannot be a link.');
    const temporary = join(directory, `${hash}.${id}.staging`);
    try {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
    if (createHash('sha256').update(await readAttachment(path)).digest('hex') !== hash) throw new Error('The saved attachment failed verification.');
    return { id, name, path, bytes: bytes.length, hash, mediaType: attachmentMediaType(bytes, name) };
  }
}
