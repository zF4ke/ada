import type { TaskThreadItem } from '../../../../packages/protocol/src/task-thread.ts';
import type { IconName } from './design-system/components.tsx';

const labels: Record<string, string> = { exec_command: 'Terminal', run_shell: 'Terminal', write_stdin: 'Command output', read_file: 'Read file', edit_file: 'Edit file', apply_patch: 'Apply patch', write_file: 'Write file', inspect_knowledge: 'Read memory', select_knowledge: 'Select memory', search_knowledge: 'Search memory', read_task_history: 'Read task history', list_skills: 'Find skills', read_skill: 'Read skill', finish_task: 'Finish task' };
export function toolPresentation(name: string): { label: string; icon: IconName } {
  const label = labels[name] ?? name.replaceAll('_', ' ').replace(/^./, value => value.toUpperCase());
  const icon: IconName = ['exec_command', 'run_shell', 'write_stdin'].includes(name) ? 'terminal' : /edit|patch|write_file/.test(name) ? 'edit' : /search|list_files/.test(name) ? 'search' : /knowledge|memory/.test(name) ? 'spark' : /browser|screen/.test(name) ? 'window' : /skill/.test(name) ? 'grid' : /history/.test(name) ? 'history' : /finish/.test(name) ? 'check' : 'document';
  return { label, icon };
}

/** Match recorded identities only; repeated names and similar commands are distinct calls. */
export function representedThreadCalls(items: readonly TaskThreadItem[]) {
  return new Set(items.flatMap(item => item.origin ? [JSON.stringify([item.origin.modelAttemptId, item.origin.callId])] : []));
}
export function pendingThreadCalls(item: TaskThreadItem, represented: Set<string>) {
  return (item.calls ?? item.proposals.map(name => ({ id: null, name, preview: null }))).map((call, index) => ({ ...call, index }))
    .filter(call => !call.id || !represented.has(JSON.stringify([item.id, call.id])));
}
