import type { InteractiveState, InteractiveValue } from './interactive-types.ts';
import { interactivePolicy } from './interactive-types.ts';

const operations = new Set(['add', 'subtract', 'multiply', 'divide', 'pow', 'min', 'max', 'round', 'if', 'eq', 'lt', 'concat']);
export const interactiveKey = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(value) && !['constructor', 'prototype', '__proto__'].includes(value);
export function validateInteractiveValue(value: unknown, state: InteractiveState, depth = 0): asserts value is InteractiveValue {
  if (depth > interactivePolicy.depth) throw Error('Interactive expression is nested too deeply.');
  if (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.length <= interactivePolicy.text) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Use a literal, state reference or documented expression.');
  const node = value as Record<string, unknown>, keys = Object.keys(node);
  if (keys.length === 1 && interactiveKey(node.get) && Object.hasOwn(state, node.get)) return;
  if (keys.length !== 2 || typeof node.op !== 'string' || !operations.has(node.op) || !Array.isArray(node.args) || node.args.length < 1 || node.args.length > 32) throw Error('Invalid interactive expression.');
  const arity = node.op === 'if' ? 3 : node.op === 'round' ? 1 : ['subtract', 'divide', 'pow', 'eq', 'lt'].includes(node.op) ? 2 : undefined;
  if (arity !== undefined && node.args.length !== arity) throw Error(`Interactive ${node.op} expects ${arity} arguments.`);
  for (const argument of node.args) validateInteractiveValue(argument, state, depth + 1);
}

/** A small arithmetic language. Model text never becomes JavaScript or HTML. */
export function evaluateInteractive(value: InteractiveValue, state: InteractiveState): number | string | boolean {
  if (typeof value !== 'object') return value;
  if ('get' in value) return state[value.get] ?? '';
  if (value.op === 'if') return evaluateInteractive(value.args[0]!, state) ? evaluateInteractive(value.args[1]!, state) : evaluateInteractive(value.args[2]!, state);
  const args = value.args.map(argument => evaluateInteractive(argument, state));
  if (value.op === 'concat') return args.join('');
  if (value.op === 'eq') return args[0] === args[1];
  const numbers = args.map(argument => typeof argument === 'number' ? argument : NaN);
  if (numbers.some(number => !Number.isFinite(number))) throw Error('This calculation needs numeric values.');
  const [first = 0, second = 0] = numbers;
  const result = value.op === 'add' ? numbers.reduce((a, b) => a + b, 0)
    : value.op === 'subtract' ? first - second : value.op === 'multiply' ? numbers.reduce((a, b) => a * b, 1)
      : value.op === 'divide' ? first / second : value.op === 'pow' ? first ** second
        : value.op === 'min' ? Math.min(...numbers) : value.op === 'max' ? Math.max(...numbers)
          : value.op === 'round' ? Math.round(first) : first < second;
  if (typeof result === 'number' && !Number.isFinite(result)) throw Error('This calculation has no finite result.');
  return result;
}
