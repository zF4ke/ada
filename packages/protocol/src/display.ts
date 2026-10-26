export type DisplayPreferences = { windowSize: number; interfaceScale: number; fitToContent: boolean };
export const defaultDisplay: DisplayPreferences = { windowSize: 100, interfaceScale: 100, fitToContent: true };

export function parseDisplayPreferences(value: unknown): DisplayPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid display settings.');
  const item = value as Record<string, unknown>;
  const percentage = (key: string, minimum: number, maximum: number, step: number) => {
    const number = item[key];
    if (typeof number !== 'number' || !Number.isInteger(number) || number < minimum || number > maximum || number % step !== 0) throw new Error('Invalid display settings.');
    return number;
  };
  if (typeof item.fitToContent !== 'boolean' || Object.keys(item).some(key => !['windowSize', 'interfaceScale', 'fitToContent'].includes(key))) throw new Error('Invalid display settings.');
  return { windowSize: percentage('windowSize', 70, 150, 10), interfaceScale: percentage('interfaceScale', 75, 200, 5), fitToContent: item.fitToContent };
}
