import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ModelError, object } from './json.ts';

export const responseTool = 'ada_response';
export async function prepareCliResponse(directory: string) {
  const receipt = join(directory, 'ada-response-receipt.json'), nonce = randomUUID();
  // This asset includes the pinned SDK schema code; the client needs no package
  // install, repository access, or global SDK to load the owned response tool.
  await writeFile(join(directory, '.opencode/plugins/ada-response.js'), await readFile(join(__dirname, 'opencode-response.mjs')));
  await writeFile(join(directory, '.opencode/ada-response-config.json'), JSON.stringify({ receipt, nonce }));
  return async (part: Record<string, unknown>) => {
    const invalid = () => new ModelError('provider_error', 'The OpenCode response capture did not match its completed tool call.');
    const state = object(part.state ?? {});
    if (state.status !== 'completed' || typeof part.sessionID !== 'string' || typeof part.callID !== 'string') throw invalid();
    let record: Record<string, unknown>;
    try {
      const bytes = await readFile(receipt);
      if (bytes.length > 4_000_000) throw invalid();
      record = object(JSON.parse(bytes.toString('utf8')));
    } catch { throw invalid(); }
    if (record.version !== 1 || record.nonce !== nonce || record.sessionID !== part.sessionID || record.callID !== part.callID) throw invalid();
    const args = object(record.args), input = object(state.input);
    if (typeof args.text !== 'string' || typeof args.calls !== 'string' || args.text !== input.text || args.calls !== input.calls) throw invalid();
    if (args.text.length + args.calls.length > 1_000_000) throw invalid();
    let calls: unknown;
    try { calls = JSON.parse(args.calls); } catch { throw invalid(); }
    if (!Array.isArray(calls)) throw invalid();
    return { text: args.text, calls };
  };
}
