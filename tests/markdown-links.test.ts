import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveMarkdownFile, artifactText, markdownFile } from '../apps/desktop/src/renderer/markdown-links.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';

test('Markdown links resolve exact delivered paths inside the current task', () => {
  const first = { taskId: 'one', path: 'ada-only-ideas.md' }, nested = { taskId: 'one', path: 'notes/more ideas.md' };
  const files = [first, nested];
  assert.equal(resolveMarkdownFile('ada-only-ideas.md', files), first);
  assert.equal(resolveMarkdownFile('./notes/more%20ideas.md', files, first), nested);
  assert.equal(resolveMarkdownFile('../ada-only-ideas.md', files, nested), first);
  assert.equal(resolveMarkdownFile('ADA-ONLY-IDEAS.MD', files), first);
  assert.equal(resolveMarkdownFile('ada-only-ideas.md', [...files, first]), first);
  assert.equal(resolveMarkdownFile('ada-only-ideas.md', [...files, { ...first, taskId: 'two' }]), undefined);
  assert.equal(resolveMarkdownFile('../ada-only-ideas.md', [...files, { ...first, taskId: 'two' }], nested), first);
  for (const path of ['missing.md', '../ada-only-ideas.md', '/ada-only-ideas.md', '//host/file.md', 'file:///C:/secrets.md', 'C:\\secrets.md', 'javascript:alert(1)', 'data:text/html,test', '%2Fada-only-ideas.md', '%00ada-only-ideas.md', '%zz', '%2e%2e/ada-only-ideas.md']) {
    assert.equal(resolveMarkdownFile(path, files), undefined, path);
  }
});

test('Markdown previews decode UTF-8 text and leave other content alone', () => {
  assert.equal(markdownFile('notes/Ideas.MD'), true); assert.equal(markdownFile('notes/file.markdown'), true); assert.equal(markdownFile('notes/file.md.exe'), false);
  const base64 = Buffer.from('# Café 日本語').toString('base64');
  assert.equal(artifactText({ mediaType: 'text/plain', base64 }), '# Café 日本語');
  assert.equal(artifactText({ mediaType: 'text/markdown', base64 }), '# Café 日本語');
  assert.equal(artifactText({ mediaType: 'application/pdf', base64 }), undefined);
});

test('Auto-hide persists independently of pin and rejects corrupted state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada window preference ')), path = join(directory, 'input.json');
  try {
    const store = new LocalStateStore(path); await store.load(); assert.equal(store.read().autoHide, undefined);
    await store.change(state => ({ ...state, autoHide: false, keepOpen: false, draft: 'Keep my draft.' }));
    const reopened = new LocalStateStore(path); await reopened.load();
    assert.equal(reopened.read().autoHide, false); assert.equal(reopened.read().keepOpen, false); assert.equal(reopened.read().draft, 'Keep my draft.');
    await writeFile(path, JSON.stringify({ ...reopened.read(), autoHide: 'false' }));
    await assert.rejects(new LocalStateStore(path).load(), /auto-hide/);
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true });
  }
});
