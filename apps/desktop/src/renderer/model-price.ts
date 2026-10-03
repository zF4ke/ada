import type { ModelEndpoint } from '../../../../packages/protocol/src/models.ts';

export function modelTokenPrice(endpoints: ModelEndpoint[], side: 'input' | 'output'): string {
  if (!endpoints.length || endpoints.some(endpoint => endpoint.price[side] === null)) return 'Not published';
  if (endpoints.some(endpoint => 'overrides' in endpoint.price.other)) return 'Variable';
  const values = endpoints.map(endpoint => endpoint.price[side]! * 1_000_000);
  const format = (value: number) => `$${value.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  const min = Math.min(...values), max = Math.max(...values);
  return min === max ? format(min) : `${format(min)} to ${format(max)}`;
}
