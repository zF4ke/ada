import { useEffect, useState } from 'react';
import type { TaskProgress as Progress } from '../../../../packages/protocol/src/work.ts';

export function TaskProgress({ taskId, active }: { taskId: string; active: boolean }) {
  const [items, setItems] = useState<Progress>([]);
  useEffect(() => {
    let current = true;
    const refresh = () => { void window.ada.taskProgress(taskId).then(next => { if (current) setItems(next); }).catch(() => {}); };
    refresh();
    const timer = active ? window.setInterval(refresh, 5000) : undefined;
    return () => { current = false; if (timer) window.clearInterval(timer); };
  }, [taskId, active]);
  if (!items.length) return null;
  return <section className="task-progress" aria-label="Recent progress">
    <h3>Recent progress</h3>
    <ol>{items.map((item, index) => <li key={`${item.at}-${index}`} data-state={item.state}>
      <span>{item.text}</span>
      <time dateTime={item.at}>{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
    </li>)}</ol>
  </section>;
}
