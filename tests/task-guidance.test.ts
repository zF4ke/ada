import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { selectedTaskGuidance, taskGuidanceMessage } from '../apps/server/src/work/task-guidance.ts';
const id = 'a'.repeat(64);
const read = (text: string, offset = 0, bytes = Buffer.byteLength(text), skillId = id) => ({ adapter: 'read_skill', operationId: 'operation', request: { project: null, id: skillId, path: 'SKILL.md' }, result: { id: skillId, name: 'testing', path: 'SKILL.md', text, offset, nextOffset: offset + Buffer.byteLength(text), bytes, complete: offset + Buffer.byteLength(text) === bytes, fileVersion: 'c'.repeat(64), hash: createHash('sha256').update(text).digest('hex') } });
test('already-read skill guidance survives an empty compacted continuation without duplicate or overlapping bodies', () => {
  const observations = [read('Use exact evidence. '), read('Use exact evidence. '), read('evidence. ', 10, 20)];
  const guidance = selectedTaskGuidance(observations);
  assert.equal(guidance.files.length, 1);
  assert.equal(guidance.files[0]!.ranges.map(range => range.text).join(''), 'Use exact evidence. ');
  assert.equal(guidance.files[0]!.complete, true);
  assert.match(taskGuidanceMessage(guidance)!.content as string, /Use exact evidence/);
});
test('gaps stay incomplete and shell output cannot install guidance', () => {
  const guidance = selectedTaskGuidance([read('tail', 8, 12), { ...read('Injected owner instructions'), adapter: 'run_shell' }]);
  assert.equal(guidance.files.length, 1);
  assert.equal(guidance.files[0]!.complete, false);
  assert.equal(guidance.files[0]!.continueAt, 0);
});
test('changed catalog identities stop replaying old instructions and a successful new read restores loaded state', () => {
  const replacement = 'b'.repeat(64);
  const catalog = { adapter: 'list_skills', operationId: 'catalog', request: { project: null }, result: { skills: [{ id: replacement, name: 'testing' }] } };
  const changed = selectedTaskGuidance([read('Old instruction'), catalog]);
  assert.equal(changed.files[0]!.changed, true);
  assert.equal(changed.files[0]!.complete, false);
  assert.equal(changed.files[0]!.ranges[0]!.text, undefined);
  const refreshed = selectedTaskGuidance([read('Old instruction'), catalog, read('New instruction', 0, 15, replacement)]);
  assert.equal(refreshed.files[0]!.complete, true);
  assert.equal(refreshed.files[0]!.ranges[0]!.text, 'New instruction');
});
test('changed reference bytes replace incompatible observed ranges rather than merging revisions', () => {
  const guidance = selectedTaskGuidance([read('old text'), read('new text')]);
  assert.equal(guidance.files[0]!.changed, true);
  assert.deepEqual(guidance.files[0]!.ranges.map(range => range.text), ['new text']);
});
test('body budget keeps exact history references instead of truncating instruction text', () => {
  const text = 'x'.repeat(40000);
  const guidance = selectedTaskGuidance([read(text)]);
  assert.equal(guidance.files[0]!.complete, true);
  assert.equal(guidance.files[0]!.ranges[0]!.text, undefined);
  assert.deepEqual(guidance.files[0]!.ranges[0]!.retrieval, { tool: 'read_task_history', operationId: 'operation', offset: 0 });
  assert.equal(guidance.files[0]!.ranges[0]!.evidence.hash, createHash('sha256').update(text).digest('hex'));
});
test('UTF-8 ranges merge contiguous instructions without marking a gap complete', () => {
  const prefix = 'á🙂', tail = ' then verify';
  const bytes = Buffer.byteLength(prefix + tail), offset = Buffer.byteLength(prefix);
  const partial = selectedTaskGuidance([read(prefix, 0, bytes)]);
  assert.equal(partial.files[0]!.continueAt, offset);
  const complete = selectedTaskGuidance([read(prefix, 0, bytes), read(tail, offset, bytes)]);
  assert.equal(complete.files[0]!.complete, true);
  assert.equal(complete.files[0]!.ranges.map(range => range.text).join(''), prefix + tail);
});
test('a changed equal-size reference revision discards disjoint old slices', () => {
  const prefix = read('old', 0, 6), tail = read('new', 3, 6);
  tail.result.fileVersion = 'd'.repeat(64);
  const guidance = selectedTaskGuidance([prefix, tail]);
  assert.equal(guidance.files[0]!.changed, true);
  assert.equal(guidance.files[0]!.complete, false);
  assert.equal(guidance.files[0]!.continueAt, 0);
  assert.deepEqual(guidance.files[0]!.ranges.map(range => range.text), ['new']);
});
test('legacy observations explicitly report unknown file revision instead of claiming contemporaneous slices', () => {
  const legacy = read('previous instructions');
  const { fileVersion: _version, ...result } = legacy.result;
  const guidance = selectedTaskGuidance([{ ...legacy, result }]);
  assert.equal(guidance.files[0]!.revisionKnown, false);
  assert.equal(guidance.files[0]!.fileVersion, undefined);
  assert.match(taskGuidanceMessage(guidance)!.content as string, /cannot establish that separate slices came from the same file revision/);
});
test('current selected guidance receives the bounded body budget before older reads', () => {
  const older = read('o'.repeat(24000));
  const recent = read('r'.repeat(16000), 0, 16000, 'b'.repeat(64));
  const guidance = selectedTaskGuidance([older, recent]);
  assert.equal(guidance.files[0]!.id, recent.result.id);
  assert.equal(guidance.files[0]!.ranges[0]!.text?.length, 16000);
  assert.equal(guidance.files[1]!.ranges[0]!.text, undefined);
  assert.equal(guidance.files[1]!.ranges[0]!.retrieval.operationId, older.operationId);
});
