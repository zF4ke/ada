export type PatchChunk = { oldLines: string[]; newLines: string[]; context?: string; endOfFile: boolean };
export type FilePatch = { kind: 'add'; path: string; text: string } | { kind: 'delete'; path: string }
  | { kind: 'update'; path: string; moveTo?: string; chunks: PatchChunk[] };
export const filePatchPolicy = { maximumTextBytes: 4_000_000 } as const;

/** Parse the Codex patch grammar, exposed as OpenCode-style JSON patchText. */
export function parseFilePatch(patchText: string): FilePatch[] {
  if (typeof patchText !== 'string' || Buffer.byteLength(patchText) > filePatchPolicy.maximumTextBytes) throw new Error('Supply a UTF-8 patch within the text file size limit.');
  const lines = patchText.replaceAll('\r\n', '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== '*** Begin Patch' || lines.at(-1) !== '*** End Patch') throw new Error('A patch must start with *** Begin Patch and end with *** End Patch.');
  const patches: FilePatch[] = []; let index = 1;
  const fail = () => new Error(`Invalid patch syntax at line ${index + 1}. Use Add File, Delete File, or Update File headers and prefixed change lines.`);
  while (index < lines.length - 1) {
    const header = /^\*\*\* (Add|Delete|Update) File: (.+)$/.exec(lines[index++]!);
    if (!header) throw fail();
    const path = header[2]!;
    if (header[1] === 'Delete') { patches.push({ kind: 'delete', path }); continue; }
    if (header[1] === 'Add') {
      const content: string[] = [];
      while (lines[index]?.startsWith('+')) content.push(lines[index++]!.slice(1));
      if (!content.length) throw fail();
      patches.push({ kind: 'add', path, text: content.join('\n') + '\n' }); continue;
    }
    let moveTo: string | undefined;
    if (lines[index]?.startsWith('*** Move to: ')) moveTo = lines[index++]!.slice('*** Move to: '.length);
    const chunks: PatchChunk[] = [];
    while (index < lines.length - 1 && (!lines[index]!.startsWith('*** ') || lines[index] === '*** End of File')) {
      let context: string | undefined;
      if (lines[index] === '@@' || lines[index]?.startsWith('@@ ')) context = lines[index++]!.slice(3) || undefined;
      const chunk: PatchChunk = { oldLines: [], newLines: [], context, endOfFile: false };
      while (index < lines.length - 1 && !lines[index]!.startsWith('@@') && !lines[index]!.startsWith('*** ')) {
        const line = lines[index++]!, prefix = line[0];
        if (![' ', '+', '-'].includes(prefix ?? '')) throw fail();
        if (prefix !== '+') chunk.oldLines.push(line.slice(1));
        if (prefix !== '-') chunk.newLines.push(line.slice(1));
      }
      if (lines[index] === '*** End of File') { chunk.endOfFile = true; index++; }
      if (!chunk.oldLines.length && !chunk.newLines.length) throw fail();
      chunks.push(chunk);
    }
    if (!chunks.length && !moveTo) throw fail();
    patches.push({ kind: 'update', path, moveTo, chunks });
  }
  if (!patches.length) throw new Error('The patch contains no file changes.');
  return patches;
}

export function patchedText(text: string, chunks: PatchChunk[]): string {
  if (!chunks.length) return text;
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const records = text.slice(bom.length).match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const endings = records.map(line => line.endsWith('\r\n') ? '\r\n' : line.endsWith('\n') ? '\n' : '');
  const ending = endings.find(ending => ending) ?? '\n';
  const lines = records.map((line, index) => endings[index] ? line.slice(0, -endings[index]!.length) : line);
  let cursor = 0;
  for (const chunk of chunks) {
    if (chunk.context) {
      const context = lines.indexOf(chunk.context, cursor);
      if (context < 0) throw new Error('Patch context was not found. Read the current file before retrying.');
      cursor = context + 1;
    }
    const matches: number[] = [];
    if (!chunk.oldLines.length) matches.push(lines.length);
    else for (let start = cursor; start <= lines.length - chunk.oldLines.length; start++) {
      if (chunk.endOfFile && start + chunk.oldLines.length !== lines.length) continue;
      if (chunk.oldLines.every((line, offset) => lines[start + offset] === line)) matches.push(start);
    }
    if (matches.length !== 1) throw new Error(matches.length ? 'Patch context is ambiguous. Include more surrounding lines.' : 'Patch lines were not found. Read the current file before retrying.');
    const start = matches[0]!;
    lines.splice(start, chunk.oldLines.length, ...chunk.newLines);
    endings.splice(start, chunk.oldLines.length, ...chunk.newLines.map(() => ending));
    cursor = start + chunk.newLines.length;
  }
  if (lines.length && endings.at(-1) === '') endings[endings.length - 1] = ending;
  return bom + lines.map((line, index) => line + endings[index]).join('');
}
