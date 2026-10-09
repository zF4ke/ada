/** Planning headroom does not impose a generation cap or consume the model's advertised output capacity. */
export const modelBudgetDefaults = { outputReserveTokens: 2048 } as const;
export type ModelContextLimits = {
  contextLength?: number;
  /** Known output capacity, not the expected output of the next request. */
  maxOutputTokens?: number;
  /** An explicitly configured output allowance used for input planning. */
  outputReserveTokens?: number;
};

export function modelOutputReserve(limits?: ModelContextLimits, actualRequestOutputLimit?: number): number {
  const reserve = actualRequestOutputLimit ?? limits?.outputReserveTokens ?? modelBudgetDefaults.outputReserveTokens;
  if (!Number.isSafeInteger(reserve) || reserve <= 0) throw new RangeError('Invalid model output planning reserve.');
  return reserve;
}
