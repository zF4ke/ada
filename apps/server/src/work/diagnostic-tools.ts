import { conversationFailureTool } from '../conversation/diagnostics.ts';
import type { Persistence } from '../persistence.ts';
import { readThreadHistoryTool, threadHistoryTools } from '../thread-history/tools.ts';
import { hostEnvironmentTool, inspectHostEnvironment } from '../host-environment.ts';
import { externalProjectsTool } from '../toolkit/external-project-tools.ts';
import { inspectExternalProjects } from '../toolkit/external-projects.ts';

export const diagnosticTools = [hostEnvironmentTool, externalProjectsTool, conversationFailureTool, ...threadHistoryTools];
export const diagnosticToolNames = new Set(diagnosticTools.map(tool => tool.function.name));
export async function readDiagnosticTool(persistence: Pick<Persistence, 'interpretation'> & Partial<Pick<Persistence, 'dataDirectory'>>, name: string, args: Record<string, unknown>) {
  if (name === hostEnvironmentTool.function.name) return inspectHostEnvironment(persistence.dataDirectory);
  if (name === externalProjectsTool.function.name) return persistence.dataDirectory ? inspectExternalProjects(persistence.dataDirectory) : { unavailable: true };
  return name === conversationFailureTool.function.name
    ? persistence.interpretation('diagnostics', args.commandId as string | undefined, args.before as number | undefined)
    : readThreadHistoryTool(name, args);
}
