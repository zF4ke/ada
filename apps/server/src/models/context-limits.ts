/** Unspecified remote output limits remain unknown; this is a budgeting fallback, not a provider cap. */
export const modelBudgetDefaults = { outputReserveTokens: 2048 } as const;
export type ModelContextLimits = { contextLength?: number; maxOutputTokens?: number };
