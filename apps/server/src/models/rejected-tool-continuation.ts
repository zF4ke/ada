import { ToolProposalError } from './json.ts';

type Call = { id: string; name: string };
const rejectedToolPolicy = { maximumCallIdCharacters: 256, maximumReportedNameCharacters: 128 } as const;

/** Only a complete native response with replayable call identities can enter correction history. */
export function retainRejectedToolContinuation(error: unknown, continuation: Record<string, unknown>, calls: Call[]) {
  const identities = new Set(calls.map(call => call.id));
  if (error instanceof ToolProposalError && error.toolFailure.kind !== 'identity' && calls.length && identities.size === calls.length &&
    calls.every(call => call.id.length > 0 && call.id.length <= rejectedToolPolicy.maximumCallIdCharacters && /^[a-zA-Z0-9_-]{1,64}$/.test(call.name))) error.rejectedContinuation = continuation;
  return error;
}

/** Names are diagnostic data, never substituted with a guessed tool. Arguments stay out of diagnostics. */
export function reportedToolNameIssues(name: string) {
  const reported = name.replace(/[^\x20-\x7E]/g, '?').slice(0, rejectedToolPolicy.maximumReportedNameCharacters);
  return [{ path: '/name', schema: '#/tool/name', keyword: 'unknown_tool', message: `Reported tool name: ${reported}` }];
}
