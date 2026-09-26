import { mkdir, writeFile } from 'node:fs/promises';
import { workTools } from '../apps/server/src/work/tools.ts';
import { knowledgeTools, knowledgeWriteTool, consolidationTool } from '../apps/server/src/knowledge/tools.ts';
import { delegationTools } from '../apps/server/src/work/delegation.ts';
import { compactContextTool } from '../apps/server/src/work/context.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import type { ToolSchema } from '../apps/server/src/models/request.ts';

function section(title: string, tools: ToolSchema[], prefix = '') {
  const entries = [...new Map(tools.map(tool => [tool.function.name, tool.function])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  return [`## ${title}`, '', ...entries.flatMap(tool => [
    `### ${prefix}${tool.name.replaceAll('_', ' ')}`, '', `Tool: \`${tool.name}\``, '', tool.description, '',
    '<details><summary>Exact input schema</summary>', '', '```json', JSON.stringify(tool.parameters, null, 2), '```', '', '</details>', '',
  ])];
}

async function main() {
  const lines = ['# Structured tool reference', '', '[Guide index](../../README.md) · [Using capabilities](capabilities.md)', '',
    'Generated from the actual schemas by `scripts/export-tool-reference.ts`. These are internal model tools, not slash commands you must memorize. Their presence does not bypass current task intent, resource admission, provider access or adapter limits.', '',
    'Use the guide pages for ordinary requests. This appendix provides exact names, purposes and input contracts for implementation work and debugging.', '',
    'The task loop offers 55 ordinary tools. Under context pressure it replaces that menu with compact_task_context. Conversation interpretation has its own six-tool menu; shared names retain the descriptions used in that context.', '',
    ...section('Task execution', [...workTools, ...knowledgeTools, knowledgeWriteTool, consolidationTool, ...delegationTools]),
    ...section('Context handoff', [compactContextTool]),
    ...section('Conversation interpretation', interpretationTools, 'Conversation: '),
  ];
  await mkdir('docs/guide', { recursive: true });
  await writeFile('docs/guide/tool-reference.md', lines.join('\n'));
  console.log('Documented task, context handoff and conversation tools.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
