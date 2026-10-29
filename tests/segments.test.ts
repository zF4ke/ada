import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentText, packSegments } from '../apps/server/src/knowledge/segments.ts';
import { embeddingTokens, validateEmbeddingInputs } from '../apps/server/src/models/embedding-input.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';

test('segmentation preserves exact Unicode source coverage, structure and final evidence', () => {
  for (const unit of ['ação café\r\n', '中文没有空格', 'اللغة العربية ', '👩🏽‍💻 🇵🇹 e\u0301 ', '<|endoftext|>', 'https://example.test/' + 'path/'.repeat(30)]) {
    const text = `# Original\r\n\r\n${unit.repeat(300)}\r\n\r\n# Final\r\nA unique final correction.`;
    const segments = segmentText(text, { target: 32, overlap: 8, maximum: 64 });
    let covered = 0, previousStart = -1;
    for (const segment of segments) {
      assert.equal(segment.text, text.slice(segment.start, segment.end));
      assert.ok(segment.start <= covered && segment.start > previousStart);
      assert.ok(segment.end > covered); assert.ok(segment.text.isWellFormed());
      assert.equal(segment.tokens, embeddingTokens(segment.text)); assert.ok(segment.tokens <= 64);
      covered = segment.end; previousStart = segment.start;
    }
    assert.equal(covered, text.length); assert.ok(segments.at(-1)!.text.endsWith('A unique final correction.'));
    assert.ok(!segments.at(-1)!.text.includes(unit.trim()), 'Section boundaries do not inherit earlier overlap');
  }
  const code = '```ts\r\nconst x = 1;\r\nconst y = 2;\r\n```\r\n';
  const source = `Intro.\r\n\r\n${code}\r\n| A | B |\r\n| 1 | 2 |\r\n`;
  assert.ok(segmentText(source, { target: 8, overlap: 0, maximum: 64 }).some(segment => segment.text === code));
  assert.equal(segmentText('').length, 0);
  assert.throws(() => segmentText('bad\ud800tail'), /surrogate/);
});

test('embedding batches enforce aggregate tokens and reject oversized input before network dispatch', async () => {
  assert.equal(embeddingTokens('hello world'), 2);
  assert.equal(embeddingTokens('antidisestablishmentarianism'), 6);
  assert.equal(embeddingTokens('お誕生日おめでとう'), 9);
  const one = segmentText(' x'.repeat(7000))[0]!;
  const batches = packSegments(Array.from({ length: 100 }, (_, ordinal) => ({ ...one, ordinal })));
  assert.equal(batches.length, 3);
  for (const batch of batches) assert.ok(validateEmbeddingInputs(batch.map(segment => segment.text)) <= 300_000);
  assert.throws(() => validateEmbeddingInputs(Array(50).fill(one.text)), /aggregate/);
  let requests = 0;
  const transport = new OpenRouter(async () => { requests++; throw new Error('No network request expected'); });
  await assert.rejects(() => transport.embed({ model: 'openai/text-embedding-3-small', generation: 'fixture', dimensions: 2, provider: {}, input: [' x'.repeat(9000)] }, 'fixture', new AbortController().signal), /Segment this input/);
  assert.equal(requests, 0);
});

test('Stop interrupts expensive token validation before any embedding request is sent', async () => {
  let requests = 0;
  const transport = new OpenRouter(async () => { requests++; throw new Error('No network request expected'); });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20);
  try {
    await assert.rejects(transport.embed({ model: 'openai/text-embedding-3-small', generation: 'fixture', dimensions: 2, provider: {}, input: Array(8).fill('A'.repeat(64_000)) }, 'fixture', controller.signal), /abort/i);
    assert.equal(requests, 0);
  } finally { clearTimeout(timer); }
});

test('a megabyte-sized block segments without overflowing the tokenizer and covers every character', () => {
  // One block with no blank lines, mixing prose and a long unbroken token, like an exported log or encoded payload.
  const text = Array.from({ length: 3000 }, (_, index) => `Line ${index}: ${'lorem ipsum dolor sit amet '.repeat(10)}${'x'.repeat(index % 7 === 0 ? 2000 : 0)}`).join('\n');
  assert.ok(text.length > 1_000_000);
  const segments = segmentText(text);
  assert.ok(segments.length > 100);
  let covered = 0;
  for (const segment of segments) { assert.ok(segment.start <= covered && segment.end > covered, 'Segments stay contiguous'); covered = segment.end; assert.ok(segment.tokens <= 8191); }
  assert.equal(covered, text.length, 'Every character is covered');
});
