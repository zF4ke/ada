import type { ModelEndpoint, Price } from '../../../../packages/protocol/src/models.ts';

export function modelTokenPrice(endpoints: ModelEndpoint[], side: 'input' | 'output'): string {
  return tokenPrice(endpoints.map(endpoint => endpoint.price), side);
}

export function routerTokenPrice(price: Price, side: 'input' | 'output'): string { return tokenPrice([price], side); }

function tokenPrice(prices: Price[], side: 'input' | 'output'): string {
  if (!prices.length || prices.some(price => price[side] === null)) return 'Not published';
  if (prices.some(price => 'overrides' in price.other)) return 'Variable';
  const values = prices.map(price => price[side]! * 1_000_000);
  const format = (value: number) => `$${value.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  const min = Math.min(...values), max = Math.max(...values);
  return min === max ? format(min) : `${format(min)} to ${format(max)}`;
}
