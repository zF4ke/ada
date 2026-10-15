export type MarkdownFile = { taskId: string; path: string };

function relativePath(value: string, base = ''): string | undefined {
  if (/^[a-z][a-z\d+.-]*:|^[\\/]/i.test(value)) return;
  let decoded: string;
  try { decoded = decodeURIComponent(value.split(/[?#]/, 1)[0]!); } catch { return; }
  if (!decoded || /[:\x00-\x1f]/.test(decoded) || /^[\\/]/.test(decoded)) return;
  const parts = base.split('/').slice(0, -1);
  for (const part of decoded.replaceAll('\\', '/').split('/')) {
    if (part === '..') { if (!parts.length) return; parts.pop(); }
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** Resolve only listed task deliverables, never an arbitrary host path. */
export function resolveMarkdownFile(href: string, files: readonly MarkdownFile[], current?: MarkdownFile): MarkdownFile | undefined {
  const path = relativePath(href, current?.path);
  if (!path) return;
  const matches = files.filter(file => (!current || file.taskId === current.taskId) && file.path.replaceAll('\\', '/').toLowerCase() === path.toLowerCase());
  const unique = [...new Map(matches.map(file => [`${file.taskId}/${file.path}`, file])).values()];
  return unique.length === 1 ? unique[0] : undefined;
}

export function markdownFile(path: string) { return /\.(md|markdown)$/i.test(path); }
export function artifactText(artifact: { mediaType: string; base64: string }) {
  return artifact.mediaType === 'text/plain' || artifact.mediaType === 'text/markdown'
    ? new TextDecoder().decode(Uint8Array.from(atob(artifact.base64), character => character.charCodeAt(0))) : undefined;
}

export const markdownPreviewPolicy = { maximumCharacters: 256_000 } as const;
