export type InteractiveState = Record<string, number | string | boolean>;
export type InteractiveValue = number | string | boolean | { get: string } | {
  op: 'add' | 'subtract' | 'multiply' | 'divide' | 'pow' | 'min' | 'max' | 'round' | 'if' | 'eq' | 'lt' | 'concat'; args: InteractiveValue[];
};
export type InteractiveNode =
  | { kind: 'text'; text: InteractiveValue }
  | { kind: 'group'; layout: 'row' | 'column'; children: InteractiveNode[] }
  | { kind: 'metric'; label: string; value: InteractiveValue; format?: 'number' | 'percent'; unit?: string }
  | { kind: 'table'; columns: string[]; rows: InteractiveValue[][] }
  | { kind: 'chart'; variant: 'bar' | 'line'; points: { label: string; value: InteractiveValue }[] }
  | { kind: 'slider' | 'number'; key: string; label: string; min: number; max: number; step: number }
  | { kind: 'select'; key: string; label: string; options: { label: string; value: string }[] }
  | { kind: 'toggle'; key: string; label: string }
  | { kind: 'submit'; label: string; prompt: string; fields: string[] };
export type InteractiveDocument = { version: 1; title?: string; state: InteractiveState; nodes: InteractiveNode[] };
export const interactivePolicy = { bytes: 80_000, nodes: 192, depth: 12, text: 8_000, stateFields: 64, points: 96 } as const;
