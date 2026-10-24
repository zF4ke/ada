import { z } from 'zod';
import { readFile, writeFile } from 'node:fs/promises';

// Bundled into a portable asset, then copied into each isolated CLI attempt.
// This tool captures data only. Ada validates and admits every proposed action.
export const AdaResponse = async () => {
  const config = JSON.parse(await readFile(new URL('../ada-response-config.json', import.meta.url), 'utf8')) as { receipt: string; nonce: string };
  return { tool: { ada_response: {
    description: 'Return the response and Ada client tool proposals. No proposed action runs here. Finish after calling.',
    args: { text: z.string(), calls: z.string().describe('JSON array of objects with name and arguments matching the Ada client catalogue. Use [] for a direct reply.') },
    async execute(args: { text: string; calls: string }, context: { sessionID: string }) {
      if (args.text.length + args.calls.length > 1_000_000) throw new Error('Ada response is too large.');
      if (!Array.isArray(JSON.parse(args.calls))) throw new Error('Ada calls must be an array.');
      const admission = JSON.parse(await readFile(new URL('../ada-response-admission.json', import.meta.url), 'utf8')) as { sessionID: string; callID: string; args: { text: string; calls: string } };
      if (admission.sessionID !== context.sessionID || typeof admission.callID !== 'string' || admission.args.text !== args.text || admission.args.calls !== args.calls) throw new Error('Ada capture has no matching admission.');
      await writeFile(config.receipt, JSON.stringify({ version: 1, nonce: config.nonce, sessionID: context.sessionID, callID: admission.callID, args }), { flag: 'wx' });
      return 'Ada response captured. No proposed actions have run. Finish with a brief acknowledgment and wait for the next Ada transcript.';
    },
  } } };
};
