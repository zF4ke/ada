import { useId, useRef, useState } from 'react';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import type { LocalState } from '../../../../packages/protocol/src/index.ts';
import { taskQuestion } from '../../../../packages/protocol/src/questions.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './task-question.css';

export function TaskQuestion({ task, controls }: { task: Task; controls?: LocalState['controls'] }) {
  const question = taskQuestion(task)!;
  const id = useId(), inFlight = useRef(false);
  const [selected, setSelected] = useState<string[]>([]), [text, setText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false), [error, setError] = useState<string>();
  const queued = controls?.find(entry => entry.command.kind === 'answer' && entry.command.questionId === question.id);
  const busy = sending || Boolean((submitted || queued) && !queued?.error);
  async function submit() {
    if (inFlight.current || busy || !selected.length && !text.trim()) return;
    inFlight.current = true; setSending(true); setError(undefined);
    try { await window.ada.answerTask(task.id, task.revision, question.id, { selections: selected, text }); setSubmitted(true); }
    catch { setError('Could not save your answer. Your text is still here.'); }
    finally { inFlight.current = false; setSending(false); }
  }
  return <li className="task-question">
    <div className="question-heading"><Icon name="conversation" /><span>Ada needs your answer</span></div>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={busy || task.intent !== 'run'}>
        <legend>{question.question}</legend>
        {question.mode !== 'text' && <>
          <p className="question-hint">{question.mode === 'multiple' ? 'Choose any that apply, or write your own answer.' : 'Choose one, or write your own answer.'}</p>
          <div className="question-options">{question.options.map(option => <label key={option.label} className="question-option" data-selected={selected.includes(option.label)}>
            <input role={question.mode === 'multiple' ? 'switch' : undefined} className={question.mode === 'multiple' ? 'ui-switch' : undefined} type={question.mode === 'single' ? 'radio' : 'checkbox'} name={`${id}-choice`} value={option.label} checked={selected.includes(option.label)} onChange={event => {
              setSelected(question.mode === 'single' ? [option.label] : event.target.checked ? [...selected, option.label] : selected.filter(value => value !== option.label));
            }} />
            <span>{option.label}{option.description && <small>{option.description}</small>}</span>
          </label>)}</div>
          {selected.length > 0 && <TextButton className="question-clear" onClick={() => setSelected([])}>Clear selection</TextButton>}
        </>}
        <label className="question-answer" htmlFor={`${id}-answer`}>{question.mode === 'text' ? 'Your answer' : 'Add detail or write another answer'}</label>
        <textarea id={`${id}-answer`} rows={3} maxLength={8000} value={text} onChange={event => setText(event.target.value)} />
        <div className="question-actions"><TextButton icon="send" type="submit" disabled={!selected.length && !text.trim()}>Send answer</TextButton>
          {busy && <span role="status">{sending ? 'Saving answer…' : queued ? 'Answer saved. Waiting to send…' : 'Answer sent…'}</span>}
          {task.intent !== 'run' && <span>Resume this task to answer.</span>}
        </div>
      </fieldset>
      {(error || queued?.error) && <InlineNotice tone="danger">{error ?? queued?.error}</InlineNotice>}
    </form>
  </li>;
}
