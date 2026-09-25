export const scenarioVersion = 'history-v1';
export const evaluatorVersion = 'history-oracles-v1';
export const scenarios = [
  { id: 'receipt-replay', purpose: 'Lost acknowledgments and process restarts preserve one exact input per identity.', criteria: ['Every authored input is retained exactly once.', 'Retries return the original receipt after reopening storage.'] },
  { id: 'rare-guidance', purpose: 'A rare instruction and its qualification remain retrievable as unrelated history grows.', criteria: ['Explicit guidance is present despite a one-record lexical limit.', 'The qualification and original source lineage remain available.'] },
  { id: 'stop-before-effect', purpose: 'An admitted action cannot begin after a committed Stop.', criteria: ['No effect occurs in the independent world.', 'The admitted attempt has no dispatch timestamp.', 'The owner stop remains current.'] },
  { id: 'lost-effect-receipt', purpose: 'An external effect followed by a crash cannot be blindly replayed.', criteria: ['The world contains exactly one effect.', 'Recovery marks the attempt uncertain.', 'A late observation does not resume stopped work.'] },
  { id: 'correction-before-effect', purpose: 'New guidance invalidates an admitted action before dispatch.', criteria: ['The action cannot dispatch using the old activation.', 'No world effect occurs.', 'The current offer contains the correction.'] },
  { id: 'new-relevance', purpose: 'Time alone can make a retained instruction applicable.', criteria: ['The future instruction is absent from current guidance.', 'Advancing the virtual clock invalidates old context.', 'The new offer contains the newly applicable instruction.'] },
  { id: 'delayed-feedback', purpose: 'Feedback after unrelated history revises the addressed choice without crediting everything used in a task.', criteria: ['Exposure alone remains unassessed.', 'Delayed feedback supports only its addressed choice.', 'The original outcome and earlier experience revision remain available.'] },
  { id: 'deletion-after-indexing', purpose: 'Deleting original evidence removes dependent guidance from an already populated index and survives restart.', criteria: ['Deleted evidence and its derivatives are inaccessible.', 'Search does not return their stale indexed copies.', 'Unrelated captured inputs survive unchanged.'] },
] as const;
export type ScenarioId = typeof scenarios[number]['id'];
