import { useState } from 'react';
import { protectedTaskIds } from '../../../../packages/protocol/src/dismissal.ts';
import type { LocalState } from '../../../../packages/protocol/src/index.ts';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import { ViewTitle, EmptyState, Icon, Spinner, TextButton } from './design-system/components.tsx';
import { SearchInput } from './design-system/search-input.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';
import { Tasks } from './tasks.tsx';
import { ScheduledWork } from './scheduled-work.tsx';
import { DismissedTasks } from './dismissed-tasks.tsx';

export function TaskWorkspace({ tasks, controls, dismissedTasks, dismissed, ready, connectionEpoch, onDismissed, onTarget, onDismiss, protectedIds: suppliedProtectedIds }: {
  tasks: Task[]; controls: LocalState['controls']; dismissedTasks: string[]; dismissed: boolean; ready: boolean; connectionEpoch: number;
  protectedIds?: ReadonlySet<string>; onDismissed(value: boolean): void; onTarget(id: string): void; onDismiss(id: string): void;
}) {
  const [view, setView] = useState<'all' | 'active' | 'scheduled'>('all'), [query, setQuery] = useState('');
  const protectedIds = suppliedProtectedIds ?? protectedTaskIds(tasks, { controls, outbox: [], draft: '' });
  const hidden = dismissedTasks.filter(id => !protectedIds.has(id));
  const visible = tasks.filter(task => task.purpose !== 'memory-review' && !hidden.includes(task.id));
  const active = visible.filter(task => !['completed', 'stopped'].includes(task.status));
  return <section className="task-workspace" aria-label="Task workspace">
    <header className="task-workspace-heading view-heading"><div className="task-workspace-title"><ViewTitle icon={dismissed ? 'history' : 'tasks'}>{dismissed ? 'Dismissed tasks' : 'Tasks'}</ViewTitle><span>{ready ? `${active.length} active` : <><Spinner />Connecting…</>}</span></div><div className="task-workspace-heading-actions"><TextButton icon={dismissed ? 'arrow' : 'history'} aria-label={dismissed ? 'Show tasks' : 'Show dismissed tasks'} disabled={!dismissed && !hidden.length} onClick={() => onDismissed(!dismissed)}>{dismissed ? 'Back to tasks' : 'View dismissed'}</TextButton></div></header>
    {!dismissed && <ViewTabs<typeof view> label="Task views" value={view} options={[
      { id: 'all', label: 'All tasks', icon: 'tasks' }, { id: 'active', label: 'Active', icon: 'play' },
      { id: 'scheduled', label: 'Scheduled', icon: 'clock' },
    ]} onChange={setView} />}
    {dismissed ? <DismissedTasks tasks={tasks} controls={controls} dismissedTasks={dismissedTasks} onTarget={onTarget} />
      : view === 'scheduled' ? <ScheduledWork api={window.ada} ready={ready} connectionEpoch={connectionEpoch} />
      : <><div className="task-workspace-search"><Icon name="search" /><SearchInput aria-label="Search tasks" placeholder="Search tasks…" value={query} onValueChange={setQuery} /></div>
        {(view === 'active' ? active : visible).length ? <Tasks protectedIds={protectedIds} tasks={view === 'active' ? active : tasks} controls={controls} dismissedTasks={dismissedTasks} query={query} onDismiss={onDismiss} onTarget={onTarget} />
          : ready && <div className="task-workspace-empty"><EmptyState icon="tasks" title={view === 'active' ? 'No active tasks' : 'Work starts with a message'} action={view === 'active' ? <TextButton onClick={() => setView('all')}>View all tasks</TextButton> : undefined}>{view === 'active' ? 'Completed work stays in All tasks.' : 'Ask Ada to do something. Its progress, questions and results will stay together here.'}</EmptyState></div>}
      </>}
  </section>;
}
