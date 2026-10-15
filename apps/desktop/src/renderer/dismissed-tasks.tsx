import { useState } from 'react';
import type { LocalState } from '../../../../packages/protocol/src/index.ts';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { SearchInput } from './design-system/search-input.tsx';
import { Tasks } from './tasks.tsx';

export function DismissedTasks({ tasks, controls, dismissedTasks, onTarget }: { tasks: Task[]; controls: LocalState['controls']; dismissedTasks: string[]; onTarget(id: string): void }) {
  const [query, setQuery] = useState(''), [error, setError] = useState<string>();
  return <section className="dismissed-tasks" aria-label="Dismissed tasks">
    <h2>Dismissed tasks</h2>
    <div className="dismissed-search"><Icon name="search" /><SearchInput aria-label="Search dismissed tasks" placeholder="Search dismissed tasks" maxLength={500} value={query} onValueChange={setQuery} /></div>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {tasks.length ? <Tasks tasks={tasks} controls={controls} dismissedTasks={dismissedTasks} query={query} onTarget={onTarget} onDismiss={() => {}}
      onRestore={id => { setError(undefined); void window.ada.restoreTask(id).catch(() => setError('Could not restore this task.')); }} /> : <p className="dismissed-empty">No dismissed tasks.</p>}
  </section>;
}
