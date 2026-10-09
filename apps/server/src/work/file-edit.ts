export type FileLineRange = { startLine?: number; lineCount?: number };

export function replaceFileText(text: string, oldString: string, newString: string): string {
  if (typeof oldString !== 'string' || !oldString.length || typeof newString !== 'string') throw new Error('Use a nonempty oldString and a string newString.');
  if (oldString === newString) throw new Error('oldString and newString must differ.');
  // Adapt LF model arguments to a consistently CRLF file without changing other bytes.
  const crlf = text.includes('\r\n') && !text.replaceAll('\r\n', '').includes('\n');
  const ending = (value: string) => crlf ? value.replace(/\r?\n/g, '\r\n') : value;
  const before = ending(oldString), after = ending(newString), index = text.indexOf(before);
  if (index < 0) throw new Error('oldString was not found. Read the relevant file lines and use their exact text.');
  if (text.indexOf(before, index + 1) >= 0) throw new Error('oldString matches more than once. Include surrounding lines to identify one location.');
  if (before === after) throw new Error('The replacement does not change the file.');
  return text.slice(0, index) + after + text.slice(index + before.length);
}

export function selectFileLines(text: string, range: FileLineRange = {}) {
  const startLine = range.startLine ?? 1, lineCount = range.lineCount;
  if (!Number.isSafeInteger(startLine) || startLine < 1 || lineCount !== undefined && (!Number.isSafeInteger(lineCount) || lineCount < 1)) throw new Error('startLine and lineCount must be positive integers.');
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [], totalLines = lines.length;
  if (startLine > Math.max(1, totalLines)) throw new Error(`startLine is past the end of this file. It has ${totalLines} lines.`);
  const endLine = Math.min(totalLines, lineCount === undefined ? totalLines : startLine + lineCount - 1);
  return { text: lines.slice(startLine - 1, endLine).join(''), startLine, endLine, totalLines,
    nextLine: endLine < totalLines ? endLine + 1 : null };
}
