import assert from 'node:assert/strict';

/** Exercise the real desktop bridge, paging and live events in the native fixture. */
export async function verifyConversationControls(page, { conversation, eventClients, directory, setProgress, resize }) {
  const pin = page.getByRole('button', { name: 'Keep Ada on top' });
  if (await pin.count()) await pin.click();
  const source = conversation.messages[0];
  let revision = conversation.handling[0].revision;
  const publish = patch => {
    revision = Math.max(revision, conversation.handling[0].revision) + 1;
    conversation.handling[0] = { ...conversation.handling[0], ...patch, revision };
    for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling: conversation.handling[0] })}\n\n`);
  };
  publish({ status: 'interpreting', stopped: undefined, error: undefined });
  await page.locator('.thinking-row').first().waitFor();
  await page.locator('.thinking-row').first().getByText('Reading memory', { exact: true }).waitFor();
  await page.locator('.thinking-row .reply-elapsed').first().waitFor();
  await page.locator('.thinking-row').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${directory}/reply-progress.png` });
  setProgress({ phase: 'reasoning', thinking: { text: 'Check the saved note before answering.', kind: 'summary' } });
  const thinking = page.locator('.thinking-row').first().getByRole('button', { name: /Thinking/ });
  try { await thinking.waitFor({ timeout: 8000 }); }
  catch (error) {
    console.error('Thinking fixture state', await page.evaluate(async () => ({ hidden: document.hidden,
      progress: await window.ada.conversationProgress(), row: document.querySelector('.thinking-row')?.innerHTML })));
    await page.screenshot({ path: `${directory}/reply-thinking-failure.png` });
    throw error;
  }
  assert.equal(await thinking.getAttribute('aria-expanded'), 'false');
  await thinking.click();
  await page.getByText('Check the saved note before answering.', { exact: true }).waitFor();
  setProgress({ phase: 'reasoning', thinking: { text: 'Check the saved note before answering.\nCompare its date with the current request.', kind: 'summary' } });
  await page.getByText('Check the saved note before answering.\nCompare its date with the current request.', { exact: true }).waitFor();
  assert.equal(await thinking.getAttribute('aria-expanded'), 'true', 'Provider text updates preserve the open reader');
  await page.screenshot({ path: `${directory}/reply-thinking-expanded.png` });
  await thinking.click();
  await page.locator('.reply-thinking-text').waitFor({ state: 'detached' });
  setProgress({ phase: 'retrying', retryAt: new Date(Date.now() + 43000).toISOString(), retryReason: 'correction' });
  await page.getByText('The response did not match the required format. Ada is correcting it.', { exact: true }).waitFor();
  assert.match(await page.locator('.thinking-row .reply-elapsed').first().textContent(), /^in \d+s$/);
  await page.screenshot({ path: `${directory}/reply-retry-reason.png` });
  assert.equal(await page.locator('.reply-thinking').count(), 1, 'The latest provider thinking remains inspectable while retrying');
  const quotaError = 'Your Codex allowance is currently exhausted.';
  setProgress({ phase: 'retrying', retryAt: new Date(Date.now() + 43000).toISOString(), retryReason: 'rate_limited', failure: { code: 'codex_usageLimitExceeded', message: quotaError } });
  await page.locator('.reply-provider-error').getByText(quotaError, { exact: true }).waitFor();
  assert.equal(await page.locator('.reply-provider-error').getAttribute('role'), 'alert');
  const task = { id: source.commandId, sourceCommandId: source.commandId, parentId: null, goal: 'Complete the retained fixture task.', model: 'fixture', intent: 'run', status: 'waiting', revision: 1,
    continuation: { providerFailure: { code: 'codex_usageLimitExceeded', message: 'Your Codex allowance is exhausted. Ada will retry automatically.' } }, generation: null,
    waitReason: 'Your Codex allowance is exhausted. Ada will retry automatically.', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), purpose: 'owner', dependencies: [] };
  conversation.tasks = [task];
  const publishTask = () => { for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++conversation.sequence, task })}\n\n`); };
  publishTask();
  await page.locator('.task-provider-error').getByText(task.waitReason, { exact: true }).waitFor();
  const noticeTypography = [];
  for (const width of [460, 760]) {
    await resize(width);
    await page.locator('.reply-provider-error').scrollIntoViewIfNeeded();
    noticeTypography.push(await page.locator('.reply-provider-error').evaluate(element => {
      const style = getComputedStyle(element), neighbor = getComputedStyle(document.querySelector('.reply-elapsed'));
      return { font: style.fontFamily, size: style.fontSize, neighborFont: neighbor.fontFamily, neighborSize: neighbor.fontSize, overflow: document.documentElement.scrollWidth > innerWidth };
    }));
    await page.screenshot({ path: `${directory}/provider-error-${width}.png` });
  }
  for (const style of noticeTypography) { assert.equal(style.font, style.neighborFont); assert.equal(style.size, style.neighborSize); assert.equal(style.overflow, false); }
  task.status = 'ready'; task.revision++; task.continuation = null; task.waitReason = null; publishTask();
  await page.locator('.task-provider-error').waitFor({ state: 'detached' });
  await resize(460);
  setProgress({ phase: 'waiting', failure: { code: 'model_unavailable', message: quotaError } });
  await page.getByText('Provider unavailable', { exact: true }).waitFor();
  await page.locator('.reply-provider-error').getByText(quotaError, { exact: true }).waitFor();
  publish({ status: 'handled' });
  await page.locator('.thinking-row').first().waitFor({ state: 'detached' });
  setProgress({ phase: 'waiting' });
  publish({ status: 'interpreting' });
  await page.locator('.thinking-row').first().getByText('Waiting for model', { exact: true }).waitFor();
  assert.equal(await page.locator('.reply-thinking').count(), 0, 'No thinking disclosure is invented when the provider sends none');
  setProgress({});
  await page.locator('.thinking-row').first().getByRole('button', { name: 'Stop reply' }).click();
  await page.getByText('Reply stopped', { exact: true }).waitFor();
  assert.equal(conversation.handling[0].stopped, true);
  assert.equal(conversation.messages[0].content, source.content, 'Stop preserves the original source');
  await page.screenshot({ path: `${directory}/reply-stopped.png` });

  const controls = await page.locator('.reply-actions').evaluate(element => {
    const wheel = element.querySelector('.context-trigger').getBoundingClientRect();
    const send = element.querySelector(':scope > .icon-button').getBoundingClientRect();
    return { wheelRight: wheel.right, sendLeft: send.left };
  });
  assert.ok(controls.sendLeft - controls.wheelRight >= 0 && controls.sendLeft - controls.wheelRight <= 5,
    'Context wheel sits immediately left of Send with a compact shared gap');

  await page.getByRole('button', { name: /context used|Context usage/ }).click();
  await page.getByRole('region', { name: 'Conversation context' }).waitFor();
  const detail = await page.locator('.context-detail').boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert.ok(detail.x >= 16 && detail.x + detail.width <= viewport.width - 16 && detail.y + detail.height <= viewport.height,
    'Context details fit inside the native window, including an almost empty conversation');
  await page.screenshot({ path: `${directory}/context-usage.png` });
  await page.getByRole('button', { name: /context used|Context usage/ }).press('Escape');
  assert.equal(await page.locator('.context-detail').count(), 0);

  await page.locator(`[data-command-id="${source.commandId}"]`).getByRole('button', { name: 'Dismiss saved input' }).click();
  await page.getByRole('button', { name: 'Show dismissed messages' }).click();
  await page.getByRole('region', { name: 'Dismissed messages' }).getByText(source.content, { exact: true }).waitFor();
  await page.screenshot({ path: `${directory}/dismissed-messages.png` });
  await page.getByRole('button', { name: 'Restore to conversation' }).click();
  await page.getByText('No dismissed messages.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Show conversation', exact: true }).click();
  await page.locator(`[data-command-id="${source.commandId}"]`).waitFor();

  publish({ status: 'failed', stopped: undefined, error: 'The local model server returned HTTP 400. Check its loaded model and server settings.' });
  await page.locator('.handling-error').getByText('The local model server returned HTTP 400. Check its loaded model and server settings.', { exact: true }).waitFor();
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
  const notice = await page.locator('.handling-error').evaluate(element => {
    const style = getComputedStyle(element);
    return { radius: style.borderRadius, background: style.backgroundColor, padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft] };
  });
  assert.equal(notice.radius, '0px');
  assert.ok(notice.padding.every(value => value === '24px'), 'Failure copy uses equal gutters');
  await page.screenshot({ path: `${directory}/flat-retry.png` });
  publish({ status: 'handled', error: undefined });
}
