import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TaskContextMeasurements, taskMeasurementPolicy, estimatedTaskInputTokens, type TaskMeasurementScope } from '../apps/server/src/work/context-calibration.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

const scope: TaskMeasurementScope = { model: 'local/model', route: { model: 'local/model', providers: ['local'], charging: 'local' },
  local: { model: 'fixture', baseUrl: 'http://127.0.0.1:1234/v1', contextLength: 32768, maxOutputTokens: 8192, images: false },
  limits: { contextLength: 32768, maxOutputTokens: 8192 }, messages: [{ role: 'system', content: 'Original template.' }, { role: 'user', content: 'x'.repeat(40000) }] };
const result: ModelAttempt = { id: 'fixture', model: scope.model, startedAt: 'fixture', status: 'complete', text: '',
  route: { configuration: { model: 'local/model', providers: ['local'], charging: 'local' }, local: scope.local as NonNullable<ModelAttempt['route']>['local'], metadata: { id: 'local/model', name: 'fixture', observedAt: '', intelligence: null, modalities: ['text'], endpoints: [] } },
  usage: { inputTokens: 8000, outputTokens: 1, cost: 0, accounting: 'observed', inputScope: 'request' } };

test('only exact request usage calibrates messages, and measurements expire and do not cross tasks or coordinators', () => {
  const readings = new TaskContextMeasurements();
  readings.record('one', scope, { id: 'fixture', messages: scope.messages }, { ...result, usage: { ...result.usage, inputScope: undefined } }, 0);
  assert.equal(readings.ratio('one', scope, 1), undefined);
  readings.record('one', scope, { id: 'fixture', messages: scope.messages }, result, 0);
  assert.equal(readings.ratio('one', scope, 1), .3125);
  assert.equal(readings.ratio('two', scope, 1), undefined);
  assert.equal(new TaskContextMeasurements().ratio('one', scope, 1), undefined);
  assert.equal(readings.ratio('one', scope, taskMeasurementPolicy.maximumAgeMilliseconds + 1), undefined);
});

test('model, template, route and local configuration changes invalidate message calibration', () => {
  for (const changed of [ { ...scope, model: 'other' }, { ...scope, route: { ...scope.route!, providers: ['other'] } },
    { ...scope, local: { ...scope.local as object, generationProfile: 'changed' } }, { ...scope, limits: { contextLength: 51200, maxOutputTokens: 8192 } },
    { ...scope, messages: [{ role: 'system' as const, content: 'Different template.' }] } ]) {
    const readings = new TaskContextMeasurements(); readings.record('one', scope, { id: 'fixture', messages: scope.messages }, result, 0);
    assert.equal(readings.ratio('one', changed, 1), undefined);
    assert.equal(readings.ratio('one', scope, 1), undefined, 'Invalidated samples cannot become current again.');
  }
});

test('dispatch under a different local route and invalid usage never admit a calibration sample', () => {
  const readings = new TaskContextMeasurements();
  readings.record('one', scope, { id: 'fixture', messages: scope.messages }, { ...result, route: { ...result.route!, local: { ...result.route!.local!, model: 'different' } } }, 0);
  readings.record('one', scope, { id: 'fixture', messages: scope.messages }, { ...result, usage: { ...result.usage, inputTokens: Infinity } }, 0);
  readings.record('one', scope, { id: 'fixture', messages: scope.messages }, { ...result, usage: { ...result.usage, inputTokens: -1 } }, 0);
  assert.equal(readings.ratio('one', scope, 1), undefined);
});


test('usage from another request and invalid supplied message ratios cannot weaken the estimate', () => {
  const readings = new TaskContextMeasurements();
  readings.record('one', scope, { id: 'different-request', messages: scope.messages }, result, 0);
  assert.equal(readings.ratio('one', scope, 1), undefined);
  for (const value of [0, -1, NaN, Infinity]) assert.throws(() => estimatedTaskInputTokens({ messages: scope.messages, tools: [] }, value), /Invalid task/);
});

test('free router usage cannot calibrate a future request that may use a different physical model', () => {
  const readings = new TaskContextMeasurements();
  const routed: TaskMeasurementScope = { ...scope, model: 'openrouter/free', route: { model: 'openrouter/free', providers: [], charging: 'free', routing: 'free-models' } };
  readings.record('one', routed, { id: 'fixture', messages: scope.messages }, { ...result, model: routed.model,
    route: { ...result.route!, configuration: routed.route! } }, 0);
  assert.equal(readings.ratio('one', routed, 1), undefined);
  readings.record('one', scope, { id: 'fixture', messages: scope.messages }, result, 0);
  assert.equal(readings.ratio('one', routed, 1), undefined);
  assert.equal(readings.ratio('one', scope, 1), undefined, 'Changing to routed inference removes prior fixed-model samples.');
});
