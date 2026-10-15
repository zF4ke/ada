import { mkdir, writeFile } from 'node:fs/promises';
import { workTools } from '../apps/server/src/work/tools.ts';
import { knowledgeTools, knowledgeWriteTool, consolidationTool, memoryInsightTool } from '../apps/server/src/knowledge/tools.ts';
import { memoryReviewAdapters } from '../apps/server/src/knowledge/review-jobs.ts';
import { delegationTools } from '../apps/server/src/work/delegation.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { registeredDeferredTools, resolveToolDiscovery, taskToolCatalog } from '../apps/server/src/work/tool-catalog.ts';
import type { ToolSchema } from '../apps/server/src/models/request.ts';

async function reference(id: string, title: string, tools: ToolSchema[]) {
  const directory = `docs/reference/tools/${id}`;
  await mkdir(directory, { recursive: true });
  const entries = [...new Map(tools.map(tool => [tool.function.name, tool])).values()].sort((a, b) => a.function.name.localeCompare(b.function.name));
  const lines = [`# ${title}`, '', '[Tool directory](../../../guide/tool-reference.md)', '',
    'Open a schema for its full description and exact input contract.', '', '| Tool | Purpose |', '| --- | --- |'];
  for (const tool of entries) {
    const value = tool.function;
    await writeFile(`${directory}/${value.name}.json`, JSON.stringify(tool, null, 2) + '\n');
    const purpose = value.description.split(/(?<=\.)\s+/)[0]!.replaceAll('|', '\\|').replaceAll('\n', ' ');
    lines.push(`| [\`${value.name}\`](${value.name}.json) | ${purpose} |`);
  }
  await writeFile(`${directory}/README.md`, lines.join('\n') + '\n');
  return `| [${title}](../reference/tools/${id}/README.md) | ${entries.length} |`;
}

async function main() {
  const eligible = [...workTools, ...knowledgeTools, knowledgeWriteTool, consolidationTool, ...delegationTools];
  const taskTools = taskToolCatalog(eligible, registeredDeferredTools());
  const initialTools = taskToolCatalog(eligible);
  const families = resolveToolDiscovery({}, eligible).families;
  const reviewTools = [...eligible, memoryInsightTool].filter(tool => memoryReviewAdapters.has(tool.function.name));
  const deferred = new Set(families.flatMap(family => family.tools));
  const indexes = [await reference('core', 'Core task tools', taskTools.filter(tool => !deferred.has(tool.function.name)))];
  for (const family of families) indexes.push(await reference(family.id, family.id[0]!.toUpperCase() + family.id.slice(1), taskTools.filter(tool => family.tools.includes(tool.function.name))));
  indexes.push(await reference('memory-review', 'Automatic memory review', reviewTools));
  indexes.push(await reference('conversation', 'Conversation reads and handling', interpretationTools));
  const lines = ['# Structured tool reference', '', '[Guide index](../README.md) | [Using capabilities](capabilities.md)', '',
    'These are model-facing tools, not commands the owner must memorize. Use the guides for ordinary requests.', '',
    `The catalog contains ${new Set(taskTools.map(tool => tool.function.name)).size} task tools. Normal execution starts with ${initialTools.length} schemas before request-specific filtering. Specialized tools load through discover_tools.`, '',
    '## Browse contracts', '', '| Group | Schemas |', '| --- | --- |', ...indexes, '',
    '## Context and authority', '',
    'Knowledge selection, memory review and history handoff each have a restricted menu. A handoff preserves discovered tools when normal execution resumes.', '',
    'A schema being present does not authorize an action or connect a provider. Ada still checks current intent, resources and adapter requirements.', '',
    'Generated from the actual schemas by `scripts/export-tool-reference.ts`. Full descriptions and JSON contracts live beside each group rather than in one large appendix.',
  ];
  await mkdir('docs/guide', { recursive: true });
  await writeFile('docs/guide/tool-reference.md', lines.join('\n'));
  console.log('Documented task visibility, deferred discovery, memory review and conversation tools.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
