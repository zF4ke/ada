import { ModelError } from './json.ts';

export const streamPolicy = { idleTimeoutMs: 120_000, maximumFrameCharacters: 4_000_000 } as const;

/** Incremental UTF-8 and SSE framing, including CRLF, comments and multiline data. */
export async function* readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal,
  policy: { idleTimeoutMs: number } = streamPolicy): AsyncGenerator<string> {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', data: string[] = [], frameSize = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const chunk = await Promise.race([reader.read(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ModelError('stream_idle', 'The provider stopped sending response data. Your input and completed tool results are retained.', true)), policy.idleTimeoutMs);
      })]).finally(() => clearTimeout(timer));
      signal?.throwIfAborted();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      // EOF proves a pending CR is a complete line ending, not half a CRLF.
      if (chunk.done && buffer.endsWith('\r')) buffer += '\n';
      if (buffer.length > streamPolicy.maximumFrameCharacters) throw new ModelError('invalid_stream', 'Provider frame exceeded the transport limit.');
      let end: number;
      while ((end = buffer.search(/[\r\n]/)) !== -1) {
        // A CR at the edge may be the first half of CRLF.
        if (buffer[end] === '\r' && end === buffer.length - 1) break;
        const line = buffer.slice(0, end);
        const length = buffer[end] === '\r' && buffer[end + 1] === '\n' ? 2 : 1;
        buffer = buffer.slice(end + length);
        if (line === '') { if (data.length) yield data.join('\n'); data = []; frameSize = 0; }
        else if (line.startsWith('data:')) {
          frameSize += line.length;
          if (frameSize > streamPolicy.maximumFrameCharacters) throw new ModelError('invalid_stream', 'Provider frame exceeded the transport limit.');
          data.push(line.slice(5).replace(/^ /, ''));
        }
      }
      if (chunk.done) break;
    }
    // The caller requires a terminal sentinel; unterminated frames never become results.
  } finally { signal?.removeEventListener('abort', cancel); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
