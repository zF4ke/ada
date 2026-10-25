import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function verifyThreadImport({ desktop, page, fixture, audit, waitForStableViewport }) {
  await mkdir('tmp/desktop', { recursive: true });
  await page.getByRole('button', { name: 'Keep Ada on top' }).click();
  await page.waitForFunction(() => !document.querySelector('.model-trigger')?.disabled);
  await page.evaluate(() => window.ada.navigate('settings'));
  await page.getByRole('dialog', { name: 'Settings', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Memory', exact: true }).click();
  const section = page.getByRole('region', { name: 'Recent conversations', exact: true });
  const resize = async width => {
    await desktop.evaluate(({ BrowserWindow }, width) => {
      const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
      view.emit('will-resize'); view.setSize(width, 780); view.emit('resized');
    }, width);
    await waitForStableViewport(page); await section.scrollIntoViewIfNeeded();
  };
  const screenshot = name => page.screenshot({ path: `tmp/desktop/thread-import-${name}.png` });
  const geometry = async () => {
    const result = await section.evaluate(element => ({
      overflow: [element, ...element.querySelectorAll('.recent-thread-list,.recent-thread-preview')].some(node => node.scrollWidth > node.clientWidth + 1),
      gaps: [...element.querySelectorAll('.thread-import-actions')].map(node => parseFloat(getComputedStyle(node).gap)),
      rows: [...element.querySelectorAll('.recent-thread-row')].map(row => ({ right: row.getBoundingClientRect().right, parent: element.getBoundingClientRect().right })),
    }));
    assert.equal(result.overflow, false, 'Conversation selection and preview must wrap inside narrow settings');
    assert.ok(result.gaps.every(gap => gap >= 8), 'Actions retain explicit gaps');
    assert.ok(result.rows.every(row => row.right <= row.parent + 1));
  };
  await resize(460);
  fixture.state.empty = true;
  await section.getByRole('button', { name: 'Review conversations', exact: true }).click();
  await section.getByText('0 conversations from the last 30 days.', { exact: true }).waitFor();
  assert.equal(await section.getByRole('button', { name: 'Import selected', exact: true }).isDisabled(), true);
  await screenshot('empty-460');
  fixture.state.empty = false;
  await section.getByRole('button', { name: 'Review conversations', exact: true }).click();
  await section.getByText('1 conversation, more available from the last 30 days.', { exact: true }).waitFor();
  assert.equal(await section.getByRole('switch').count(), 2, 'One range control and one canonical conversation appear');
  await section.getByRole('group', { name: 'Choose conversations', exact: true }).getByRole('switch').first().uncheck();
  await section.getByRole('button', { name: 'Show more conversations', exact: true }).click();
  await section.getByText('2 conversations from the last 30 days.', { exact: true }).waitFor();
  await section.getByRole('button', { name: 'Import selected (1)', exact: true }).waitFor();
  assert.equal(await section.getByRole('group', { name: 'Choose conversations', exact: true }).getByRole('switch').first().isChecked(), false, 'Later pages preserve an earlier deselection');
  assert.equal(await section.getByRole('group', { name: 'Choose conversations', exact: true }).count(), 1);
  assert.ok(fixture.state.listCalls.some(call => call.provider === 'codex' && call.cursor === 'next-page'), 'Show more requests later metadata pages');
  await geometry(); await screenshot('populated-460'); await audit(page, 'thread-import-populated-460');
  await section.getByRole('button', { name: 'Clear selection', exact: true }).click();
  assert.equal(await section.getByRole('button', { name: 'Import selected', exact: true }).isDisabled(), true);
  await section.getByRole('button', { name: 'Select shown', exact: true }).click();
  await resize(640); await geometry(); await screenshot('populated-640');
  await section.getByRole('button', { name: 'Preview', exact: true }).first().click();
  const preview = section.locator('.recent-thread-preview');
  await section.getByRole('region', { name: 'Conversation preview', exact: true }).waitFor();
  await preview.getByText(/Please fix the missing notification sound\./).waitFor();
  assert.equal(await preview.getByText('You', { exact: true }).count(), 1);
  assert.equal(await preview.getByText('Assistant', { exact: true }).count(), 1);
  const visiblePreview = await preview.evaluate(element => { const bounds = element.getBoundingClientRect(); return bounds.top >= 0 && bounds.top < innerHeight - 32; });
  assert.equal(visiblePreview, true, 'Preview scrolls its result into view without another click');
  await geometry(); await screenshot('preview-640');
  await audit(page, 'thread-import-preview-640');
  await section.getByRole('button', { name: 'Close preview', exact: true }).click();
  await section.getByRole('button', { name: 'Import selected (2)', exact: true }).click();
  await section.getByText('4 messages imported.', { exact: true }).waitFor();
  assert.equal(fixture.state.calls.length, 3, 'Importer requests the next page before moving to the next selected thread');
  assert.equal(fixture.state.calls[1].cursor, 50);
  await section.getByRole('button', { name: 'Import selected (2)', exact: true }).click();
  await section.getByText('0 messages imported, 4 already current.', { exact: true }).waitFor();
  fixture.state.failPreview = true;
  await section.getByRole('button', { name: 'Preview', exact: true }).first().click();
  await section.getByText(/Could not preview this conversation\. Refresh and try again\./).waitFor();
  fixture.state.failPreview = false; fixture.state.failImport = true;
  await section.getByRole('button', { name: 'Import selected (2)', exact: true }).click();
  await section.getByText(/Import stopped\. Saved messages remain available; retry to continue\./).waitFor();
  fixture.state.failImport = false; fixture.state.failProvider = 'codex';
  await section.getByRole('button', { name: 'Review conversations', exact: true }).click();
  await section.getByText('1 conversation from the last 30 days.', { exact: true }).waitFor();
  await section.getByText(/Codex history is unavailable on this PC/).waitFor();
  assert.doesNotMatch(await section.innerText(), /Error invoking remote method|ada:recent-threads/, 'Transport implementation details stay out of the owner-facing warning');
  assert.equal(await section.getByRole('switch').count(), 2, 'One unavailable provider does not hide the other history or range control');
  await resize(460); await geometry(); await screenshot('failed-provider-460'); await audit(page, 'thread-import-failed-provider-460');
  await section.getByRole('switch', { name: 'Include conversations older than 30 days', exact: true }).check();
  await section.getByRole('textbox', { name: 'Search conversation messages', exact: true }).fill('calendar');
  await section.getByRole('button', { name: 'Search', exact: true }).click();
  await section.getByText(/More messages remain\./).waitFor();
  await section.getByText(/Read Calendar events without creating or editing them\./).waitFor();
  assert.ok(fixture.state.searchCalls.some(call => call.allHistory === 'true' && call.query === 'calendar'), 'Topic searches reach all-history message search');
  await section.getByRole('button', { name: 'Search more messages', exact: true }).click();
  await section.getByText(/Available history searched\. Some history is unavailable\./).waitFor();
  assert.doesNotMatch(await section.innerText(), /Search finished\./, 'A provider error prevents claiming complete historical coverage');
  await geometry(); await screenshot('all-history-search-460'); await audit(page, 'thread-import-all-history-search-460');
  await section.getByRole('textbox', { name: 'Search conversation messages', exact: true }).fill('');
  await section.getByRole('button', { name: 'Review conversations', exact: true }).click();
  await section.getByText('1 conversation across all history.', { exact: true }).waitFor();
  fixture.state.holdImports = true;
  const calls = fixture.state.calls.length;
  await section.getByRole('button', { name: 'Import selected (1)', exact: true }).click();
  await section.getByRole('button', { name: 'Stop import', exact: true }).waitFor();
  await section.getByRole('button', { name: 'Stop import', exact: true }).click();
  for (let check = 0; fixture.state.pending.length === 0 && check < 40; check++) await page.waitForTimeout(25);
  assert.equal(fixture.state.pending.length, 1);
  fixture.release();
  await section.getByText('Stopped. 0 messages imported, 2 already current.', { exact: true }).waitFor();
  assert.equal(fixture.state.calls.length, calls + 1, 'Stop finishes the current page and prevents further page requests');
  assert.equal(await section.getByRole('button', { name: 'Stop import', exact: true }).count(), 0);
  console.log('Native recent-thread review, narrow layouts, preview, canonical dedup, incremental import, partial-provider errors and stop passed.');
}
