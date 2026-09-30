export type CostTotal = {
  /** USD, summed from observed accounting only. */
  usd: number;
  requests: number;
  known: number;
  pending: number;
  unknown: number;
  subscription?: number;
  unsupported?: number;
  conflicts?: number;
};
export type CostSummary = {
  observedAt: string;
  since: string | null;
  dayStart: string;
  today: CostTotal;
  total: CostTotal;
  models: { model: string; kind: 'chat' | 'embedding'; total: CostTotal }[];
  recent?: { id: string; model: string; providers: string[]; startedAt: string; cost: number | null; pending: boolean; error?: string; conflict?: boolean }[];
};
export type AccountingHistory = { reports: { sequence: number; observedAt: string; origin: 'stream' | 'generation'; usage: import('./models.ts').ModelUsage }[]; olderCursor: number | null };
