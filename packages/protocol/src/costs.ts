export type CostTotal = {
  /** USD, summed from observed accounting only. */
  usd: number;
  requests: number;
  known: number;
  pending: number;
  unknown: number;
  subscription?: number;
};
export type CostSummary = {
  observedAt: string;
  since: string | null;
  dayStart: string;
  today: CostTotal;
  total: CostTotal;
  models: { model: string; kind: 'chat' | 'embedding'; total: CostTotal }[];
};
