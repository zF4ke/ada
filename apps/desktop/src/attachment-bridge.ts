import { clipboard, nativeImage, type IpcMain } from 'electron';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Attachments, readAttachment } from '../../../packages/protocol/src/attachment-files.ts';
import { parseAttachments, type Attachment, type AttachmentInput } from '../../../packages/protocol/src/attachments.ts';
import type { LocalStateStore } from './local-state.ts';

export function registerAttachments(ipc: IpcMain, guard: (event: Electron.IpcMainInvokeEvent) => void, local: LocalStateStore, directory: string) {
  const storage = new Attachments(directory);
  ipc.handle('ada:attach', (event, input: AttachmentInput) => { guard(event); return storage.stage(input); });
  ipc.handle('ada:attachments', (event, attachments: Attachment[]) => { guard(event); return local.saveAttachments(attachments); });
  ipc.handle('ada:attachment-preview', async (event, attachment: Attachment) => {
    guard(event); const [item] = parseAttachments([attachment]);
    if (!item!.mediaType.startsWith('image/') || !resolve(item!.path).startsWith(resolve(directory) + sep)) return null;
    const bytes = await readAttachment(item!.path);
    if (createHash('sha256').update(bytes).digest('hex') !== item!.hash) throw new Error('The attachment changed.');
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    return image.resize(width >= height ? { width: Math.min(width, 640) } : { height: Math.min(height, 480) }).toDataURL();
  });
  ipc.handle('ada:paste-files', async event => {
    guard(event);
    const paths: string[] = [];
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        if (type !== 'text/uri-list' && !/osclipboard;format="(?:CF_HDROP|FileNameW)"/i.test(type)) continue;
        const value = await item.getType(type);
        if (!('arrayBuffer' in value)) continue;
        const bytes = Buffer.from(await value.arrayBuffer());
        if (type === 'text/uri-list') {
          for (const line of bytes.toString().split(/\r?\n/)) if (line.startsWith('file:')) paths.push(fileURLToPath(line));
        } else if (type.includes('FileNameW')) paths.push(...bytes.toString('utf16le').split('\0').filter(Boolean));
        else if (bytes.length >= 20) {
          const offset = bytes.readUInt32LE(0);
          if (offset >= 20 && offset < bytes.length) paths.push(...bytes.subarray(offset).toString(bytes.readUInt32LE(16) ? 'utf16le' : 'latin1').split('\0').filter(Boolean));
        }
      }
    }
    const unique = [...new Set(paths)];
    if (unique.length > 20) throw new Error('Paste up to 20 files at a time.');
    const staged: Attachment[] = [];
    for (const path of unique) staged.push(await storage.stage({ name: basename(path), path }));
    return staged;
  });
}
