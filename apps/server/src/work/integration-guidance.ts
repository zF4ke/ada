import type { ToolSchema } from '../models/request.ts';

/** Rebuilt from eligible exposed tools, so guides survive compaction without entering unrelated requests. */
export function integrationGuidance(tools: readonly ToolSchema[], guides: readonly { text: string; names: readonly string[] }[] = []) {
  const names = new Set(tools.map(tool => tool.function.name));
  return guides.filter(guide => guide.names.some(name => names.has(name))).map(guide => guide.text).join('\n');
}
