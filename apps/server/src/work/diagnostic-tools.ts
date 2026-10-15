import { conversationFailureTool } from '../conversation/diagnostics.ts';
import type { Persistence } from '../persistence.ts';
import { readThreadHistoryTool, threadHistoryTools } from '../thread-history/tools.ts';

export const diagnosticTools = [conversationFailureTool, ...threadHistoryTools];
export const diagnosticToolNames = new Set(diagnosticTools.map(tool => tool.function.name));
export async function readDiagnosticTool(persistence: Pick<Persistence, 'interpretation'>, name: string, args: Record<string, unknown>) {
  return name === conversationFailureTool.function.name
    ? persistence.interpretation('diagnostics', args.commandId as string | undefined, args.before as number | undefined)
    : readThreadHistoryTool(name, args);
}
