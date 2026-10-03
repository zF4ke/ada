/** Semantic repair consumes another inference. Transient connection retries use a separate policy. */
export const modelRepairPolicy = { maximumConsecutiveRepairs: 3 } as const;
export function semanticRepairExhausted(failures: number): boolean {
  return failures >= modelRepairPolicy.maximumConsecutiveRepairs;
}
