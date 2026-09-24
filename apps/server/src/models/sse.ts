import { ModelError } from './json.ts';

/** Incremental UTF-8 and SSE framing, including CRLF, comments and multiline data. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', data: string[] = [], frameSize = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      // EOF proves a pending CR is a complete line ending, not half a CRLF.
      if (chunk.done && buffer.endsWith('\r')) buffer += '\n';
      if (buffer.length > 4_000_000) throw new ModelError('invalid_stream', 'Provider frame exceeded the transport limit.');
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
          if (frameSize > 4_000_000) throw new ModelError('invalid_stream', 'Provider frame exceeded the transport limit.');
          data.push(line.slice(5).replace(/^ /, ''));
        }
      }
      if (chunk.done) break;
    }
    // The caller requires a terminal sentinel; unterminated frames never become results.
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
