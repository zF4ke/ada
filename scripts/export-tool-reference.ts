import { mkdir, writeFile } from 'node:fs/promises';
import { workTools } from '../apps/server/src/work/tools.ts';
import { knowledgeTools, knowledgeWriteTool, consolidationTool, memoryInsightTool } from '../apps/server/src/knowledge/tools.ts';
import { memoryReviewAdapters } from '../apps/server/src/knowledge/review-jobs.ts';
import { delegationTools } from '../apps/server/src/work/delegation.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { registeredDeferredTools, resolveToolDiscovery, taskToolCatalog } from '../apps/server/src/work/tool-catalog.ts';
import type { ToolSchema } from '../apps/server/src/models/request.ts';

function section(title: string, tools: ToolSchema[], prefix = '', visibility = new Map<string, string>()) {
  const entries = [...new Map(tools.map(tool => [tool.function.name, tool.function])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  return [`## ${title}`, '', ...entries.flatMap(tool => [
    `### ${prefix}${tool.name.replaceAll('_', ' ')}`, '', `Tool: \`${tool.name}\``, '', ...(visibility.has(tool.name) ? [`Availability: ${visibility.get(tool.name)}`, ''] : []), tool.description, '',
    '<details><summary>Exact input schema</summary>', '', '```json', JSON.stringify(tool.parameters, null, 2), '```', '', '</details>', '',
  ])];
}

async function main() {
  const eligible = [...workTools, ...knowledgeTools, knowledgeWriteTool, consolidationTool, ...delegationTools];
  const taskTools = taskToolCatalog(eligible, registeredDeferredTools());
  const initialTools = taskToolCatalog(eligible);
  const families = resolveToolDiscovery({}, eligible).families;
  const visibility = new Map(eligible.map(tool => [tool.function.name, 'Core schema, offered during normal execution when eligible.']));
  for (const family of families) for (const name of family.tools) visibility.set(name, `Deferred ${family.id} family. Load it through discover_tools before proposing it.`);
  visibility.set('discover_tools', 'Discovery schema, offered during normal execution when eligible families exist. Call alone.');
  const reviewTools = [...eligible, memoryInsightTool].filter(tool => memoryReviewAdapters.has(tool.function.name));
  const lines = ['# Structured tool reference', '', '[Guide index](../README.md) | [Using capabilities](capabilities.md)', '',
    'Generated from the actual schemas by `scripts/export-tool-reference.ts`. These are internal model tools, not slash commands you must memorize. Their presence does not bypass current task intent, resource admission, provider access or adapter limits.', '',
    'Use the guide pages for ordinary requests. This appendix provides exact names, purposes and input contracts for implementation work and debugging.', '',
    `This appendix describes ${new Set(taskTools.map(tool => tool.function.name)).size} distinct task tools, including discover_tools and compact_task_context. The normal undiscovered catalog has ${initialTools.length} schemas before request-specific eligibility and context planning. Specialized schemas are loaded progressively; this catalog is not a promise that every tool is offered on every request.`, '',
    'Knowledge selection can offer only retrieval and task-history tools until an activation is ready. Automatic memory review uses its own restricted menu. When the context planner requests a history handoff, that request offers only compact_task_context. After a successful handoff, the task returns to its eligible catalog, preserving discovered tools. Conversation interpretation has a separate menu; shared names retain the descriptions used in that context.', '',
    '## Deferred families', '', '| Family | Purpose | Tools |', '| --- | --- | --- |',
    ...families.map(family => `| ${family.id} | ${family.description} | ${family.tools.map(name => `\`${name}\``).join(', ')} |`), '',
    ...section('Task execution', taskTools, '', visibility),
    ...section('Automatic memory review', reviewTools, 'Memory review: '),
    ...section('Conversation interpretation', interpretationTools, 'Conversation: '),
  ];
  await mkdir('docs/guide', { recursive: true });
  await writeFile('docs/guide/tool-reference.md', lines.join('\n'));
  console.log('Documented task visibility, deferred discovery, memory review and conversation tools.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
