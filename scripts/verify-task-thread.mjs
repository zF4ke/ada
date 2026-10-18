import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { verifyWindowExpand } from './verify-window-expand.mjs';

export async function verifyTaskThread({ desktop, page, rail, conversation, eventClients, audit, waitForStableViewport, settlePending }) {
  const settleBounds = () => desktop.evaluate(async ({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    let previous = '', stable = 0;
    for (let frame = 0; frame < 150; frame++) {
      await new Promise(resolve => setTimeout(resolve, 20));
      const current = JSON.stringify(view.getBounds()); stable = previous === current ? stable + 1 : 0; previous = current;
      if (stable >= 10) return;
    }
    throw new Error('Native reader bounds did not settle.');
  });
  await page.getByRole('button', { name: 'Keep Ada on top' }).click();
  await verifyWindowExpand({ desktop, page, location: 'toolbar' });
  const task = { id: randomUUID(), parentId: null, sourceCommandId: null, goal: 'Review the tool delivery and implement the correction', model: 'fixture', intent: 'run', status: 'running', revision: 1,
    generation: null, waitReason: null, continuation: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), dependencies: [] };
  conversation.tasks = [task];
  for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++conversation.sequence, task })}\n\n`);
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.locator('.task-row > .disclosure > .disclosure-trigger').click();
  const detail = page.locator('.task-detail').first();
  const spacing = await detail.evaluate(element => {
    const buttons = [...element.children].filter(child => child.matches('button'));
    return { gap: parseFloat(getComputedStyle(element).rowGap), buttons: buttons.map(button => ({ top: button.getBoundingClientRect().top, bottom: button.getBoundingClientRect().bottom })) };
  });
  assert.equal(spacing.gap, 12);
  assert.ok(spacing.buttons[1].top - spacing.buttons[0].bottom >= spacing.gap, 'Thread and reply buttons have a visible gap');
  await page.screenshot({ path: 'tmp/desktop/task-detail-spacing.png' });
  await page.getByRole('button', { name: 'Open task thread', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Task thread', exact: true });
  const verifyFullWindow = async () => {
    const geometry = await dialog.evaluate(element => {
      const bounds = element.getBoundingClientRect(), style = getComputedStyle(element);
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, viewport: [innerWidth, innerHeight], border: style.borderTopWidth, radius: style.borderTopLeftRadius, shadow: style.boxShadow };
    });
    assert.equal(geometry.x, 0, 'Task thread fills the window without an inset frame.');
    assert.equal(geometry.y, 0);
    assert.deepEqual([geometry.width, geometry.height], geometry.viewport);
    assert.equal(geometry.border, '0px'); assert.equal(geometry.radius, '0px'); assert.equal(geometry.shadow, 'none');
  };
  await dialog.getByText('I found the delivery problem in the context fitter.', { exact: true }).first().waitFor();
  await settleBounds();
  await verifyFullWindow();
  await verifyWindowExpand({ desktop, page, scope: dialog, location: 'task-thread' });
  if (process.argv.includes('--window-expand-only')) {
    console.log('Background fixture verified both expand controls and compact size restoration. Live desktop placement and pointer-driven resizing were not tested.');
    return;
  }
  await desktop.evaluate(({ BrowserWindow, screen }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    const bounds = view.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
    view.setBounds({ ...bounds, x: Math.round(area.x + (area.width - bounds.width) / 2), y: Math.round(area.y + (area.height - bounds.height) / 2) });
    globalThis.readerMotionFrames = [];
    const record = () => setImmediate(() => { if (!view.isDestroyed()) globalThis.readerMotionFrames.push(view.getBounds()); });
    view.on('resize', record); view.on('move', record);
  });
  await waitForStableViewport(page);
  await settleBounds();
  const before = await desktop.evaluate(({ BrowserWindow }) => {
    globalThis.readerMotionFrames = [];
    return BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds();
  });
  await dialog.getByRole('button', { name: 'Expand window', exact: true }).click();
  await waitForStableViewport(page);
  await settleBounds();
  const expanded = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds());
  await verifyFullWindow();
  assert.ok(expanded.width > before.width && expanded.height > before.height);
  const frames = await desktop.evaluate(() => globalThis.readerMotionFrames);
  assert.ok(frames.filter(bounds => bounds.width > before.width && bounds.width < expanded.width).length > 2, 'Native expansion includes intermediate bounds');
  for (const bounds of frames) {
    assert.ok(Math.abs(bounds.x + bounds.width / 2 - before.x - before.width / 2) <= 1, 'Horizontal center stays fixed');
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - before.y - before.height / 2) <= 1, `Vertical center stays fixed: ${JSON.stringify({ before, bounds, expanded })}`);
  }
  await page.screenshot({ path: 'tmp/desktop/task-thread.png' });
  await audit(page, 'task-thread');
  const reader = dialog.locator('.task-thread-reader');
  assert.equal(await reader.locator('.task-thread-evidence').count(), 0, 'Closed rows do not mount or retrieve full evidence.');
  assert.equal(await reader.locator('.task-thread-tool[data-outcome="succeeded"] .task-tool-status').count(), 0, 'Completed tools have no visual status marker.');
  assert.equal(await dialog.getByRole('button', { name: 'Tool calls', exact: true }).count(), 0);
  assert.equal(await dialog.getByRole('button', { name: 'Tool details', exact: true }).count(), 0);
  assert.ok(await reader.locator('.task-tool-preview', { hasText: 'rg source' }).count() > 0, 'Commands are visible before opening details.');
  const rowHeight = await reader.locator('.task-tool-row').first().evaluate(element => element.getBoundingClientRect().height);
  assert.ok(rowHeight <= 36 && rowHeight >= 32, `Closed tool rows stay compact: ${rowHeight}`);
  assert.equal(await reader.locator('[data-attempt="operation-10"]').getByText('Working', { exact: true }).count(), 1);
  settlePending();
  await reader.evaluate(element => { element.scrollTop = 40; element.dispatchEvent(new Event('scroll')); });
  const scroll = await reader.evaluate(element => element.scrollTop);
  await reader.locator('[data-attempt="operation-10"]').getByText('Working', { exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await reader.evaluate(element => element.scrollTop), scroll, 'Live refresh keeps the manual reading position');
  assert.equal(await reader.locator('[data-attempt="operation-10"]').getByText('Working', { exact: true }).count(), 0, 'An older pending attempt updates after falling outside the newest page');
  for (let attempt = 0; attempt < 4; attempt++) {
    if (await dialog.getByText('Started by inspecting the current source.', { exact: true }).count()) break;
    const marker = reader.locator('.scroll-loader').first();
    const cursor = await marker.getAttribute('data-scroll-cursor');
    await marker.scrollIntoViewIfNeeded();
    await page.waitForFunction(cursor => !document.querySelector(`.task-thread-reader .scroll-loader[data-scroll-cursor="${cursor}"]`), cursor);
  }
  await dialog.getByText('Started by inspecting the current source.', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Thinking', exact: true }).last().click();
  await dialog.getByText('The current result is present. I can implement the correction.', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: /^Read task history\. Requested/ }).first().click();
  await dialog.getByText('read_task_history', { exact: true }).waitFor();
  await dialog.getByText('8000', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: /^Terminal: rg source\. Completed/ }).first().click();
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
  await dialog.locator('.task-tool-details').getByText('rg source', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Read more', exact: true }).click();
  await dialog.getByText('remaining command output', { exact: true }).waitFor();
  assert.notEqual(await dialog.locator('pre').last().evaluate(element => getComputedStyle(element).userSelect), 'none');
  await page.screenshot({ path: 'tmp/desktop/task-thread-evidence.png' });
  await dialog.getByRole('button', { name: 'Compact window', exact: true }).click();
  await waitForStableViewport(page);
  await settleBounds();
  const restored = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds());
  assert.equal(restored.width, before.width);
  assert.deepEqual(restored, before);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await desktop.evaluate(() => { globalThis.readerMotionFrames = []; });
  await dialog.getByRole('button', { name: 'Expand window', exact: true }).click();
  await waitForStableViewport(page);
  const reducedFrames = await desktop.evaluate(() => globalThis.readerMotionFrames);
  assert.ok(reducedFrames.every(bounds => bounds.width === expanded.width && bounds.height === expanded.height), 'Reduced motion changes bounds immediately');
  await dialog.getByRole('button', { name: 'Compact window', exact: true }).click();
  await waitForStableViewport(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(async () => {
    await window.ada.expandTaskThread(true, false);
    await new Promise(resolve => setTimeout(resolve, 80));
    await window.ada.expandTaskThread(false, false);
  });
  await settleBounds();
  assert.deepEqual(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds()), before, 'Interrupted expansion restores the original bounds');
  await desktop.evaluate(({ BrowserWindow }) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(460, 620); view.emit('resized'); });
  await waitForStableViewport(page); await verifyFullWindow();
  await page.screenshot({ path: 'tmp/desktop/task-thread-narrow.png' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Open task thread' }).waitFor();
  const completedTask = { ...task, status: 'completed', revision: 2, continuation: { result: { summary: 'Implemented and verified the requested correction.', files: [{ path: 'handoff.txt' }] } } };
  conversation.tasks = [completedTask];
  for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++conversation.sequence, task: completedTask })}\n\n`);
  await page.waitForTimeout(200);
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  const trigger = page.locator('.task-row > .disclosure > .disclosure-trigger').first();
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await detail.getByText(completedTask.continuation.result.summary, { exact: true }).waitFor();
  const completedSpacing = await detail.evaluate(element => {
    const children = [...element.children].filter(child => child.getBoundingClientRect().height > 0);
    return children.slice(1).map((child, index) => child.getBoundingClientRect().top - children[index].getBoundingClientRect().bottom);
  });
  assert.ok(completedSpacing.every(gap => gap >= 12), 'Summary, delivered files, reply and evidence have consistent separation');
  await settleBounds();
  await detail.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/task-detail-spacing.png' });
  console.log('Task thread pagination, visible thinking, tool evidence continuation, manual scroll, native expansion and keyboard close passed.');
}
