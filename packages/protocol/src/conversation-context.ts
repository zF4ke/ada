/** Usage belongs to the latest request for the selected model, not the retained archive. */
export type ConversationContext = {
  model: string;
  contextTokens: number | null;
  outputReserve: number;
  inputBudget: number | null;
  request: null | {
    id: string;
    commandId: string;
    status: 'prepared' | 'active' | 'finished';
    inputTokens: number;
    counting: 'reported' | 'estimated';
    historySources: number;
    followUpSources: number;
    omitted: boolean;
  };
};
