import google from '../../../../resources/prompts/integrations/google.md';
import discord from '../../../../resources/prompts/integrations/discord.md';
import type { ToolSchema } from '../models/request.ts';

const guides = [
  { text: google, names: new Set(['calendar_list', 'calendar_events', 'calendar_task_lists', 'calendar_tasks', 'calendar_write_event', 'calendar_write_task']) },
  { text: discord, names: new Set(['discord_read', 'capture_discord_messages']) },
];

/** Rebuilt from eligible exposed tools, so guides survive compaction without entering unrelated requests. */
export function integrationGuidance(tools: readonly ToolSchema[]) {
  const names = new Set(tools.map(tool => tool.function.name));
  return guides.filter(guide => [...guide.names].some(name => names.has(name))).map(guide => guide.text).join('\n');
}
