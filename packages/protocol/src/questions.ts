import type { Task } from './work.ts';

export type OwnerQuestion = { question: string; mode: 'text' | 'single' | 'multiple'; options: { label: string; description?: string }[] };
export type OwnerAnswer = { selections: string[]; text: string };

export function parseOwnerQuestion(value: unknown): OwnerQuestion {
  const input = value as Partial<OwnerQuestion> | null;
  if (!input || typeof input.question !== 'string' || !input.question.trim() || input.question.length > 2000) throw new Error('Provide a question.');
  const mode = input.mode ?? 'text', options = input.options ?? [];
  if (!['text', 'single', 'multiple'].includes(mode) || !Array.isArray(options) || options.length > 8 ||
    (mode === 'text' ? options.length !== 0 : options.length < 2)) throw new Error('Choice questions need two to eight options.');
  if (options.some(option => !option || typeof option.label !== 'string' || !option.label.trim() || option.label.length > 120 ||
    option.description !== undefined && (typeof option.description !== 'string' || option.description.length > 400)) ||
    new Set(options.map(option => option.label.trim().toLocaleLowerCase())).size !== options.length) throw new Error('Use distinct, short option labels.');
  return { question: input.question.trim(), mode, options: options.map(option => ({ label: option.label.trim(), ...(option.description ? { description: option.description } : {}) })) };
}

export function taskQuestion(task: Task): (OwnerQuestion & { id: string }) | null {
  const state = task.continuation as { ownerQuestion?: string; ownerQuestionId?: string; ownerQuestionMode?: OwnerQuestion['mode']; ownerQuestionOptions?: OwnerQuestion['options'] } | null;
  if (task.status !== 'waiting' || !state?.ownerQuestion) return null;
  return { ...parseOwnerQuestion({ question: state.ownerQuestion, mode: state.ownerQuestionMode, options: state.ownerQuestionOptions }), id: state.ownerQuestionId ?? `legacy-${task.id}-${task.revision}` };
}

export function parseOwnerAnswer(value: unknown, question?: OwnerQuestion): OwnerAnswer {
  const answer = value as OwnerAnswer | null;
  if (!answer || !Array.isArray(answer.selections) || answer.selections.length > 8 || answer.selections.some(item => typeof item !== 'string' || item.length > 120) ||
    new Set(answer.selections).size !== answer.selections.length || typeof answer.text !== 'string' || answer.text.length > 8000 ||
    !answer.selections.length && !answer.text.trim()) throw new Error('Choose an option or write an answer.');
  if (question && (answer.selections.some(label => !question.options.some(option => option.label === label)) ||
    question.mode === 'text' && answer.selections.length || question.mode === 'single' && answer.selections.length > 1)) throw new Error('The answer does not match this question.');
  return { selections: [...answer.selections], text: answer.text.trim() };
}
