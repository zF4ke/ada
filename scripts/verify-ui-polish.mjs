import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function verifyUiPolish({ desktop, page, rail, audit, waitForStableViewport }) {
  await mkdir('tmp/desktop', { recursive: true });
  await page.getByRole('button', { name: 'Keep Ada open while using other windows' }).click();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(560, 640));
  await waitForStableViewport(page);
  const failure = page.locator('.handling-error');
  await failure.waitFor();
  await failure.scrollIntoViewIfNeeded();
  const spacing = await failure.evaluate(row => {
    const style = getComputedStyle(row), bounds = row.getBoundingClientRect();
    return { top: style.marginTop, bottom: style.marginBottom, precedingPadding: getComputedStyle(row.previousElementSibling).paddingBottom,
      padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft], nestedNotices: row.querySelectorAll('.inline-notice').length, overflow: bounds.right > innerWidth };
  });
  assert.equal(spacing.top, spacing.bottom, 'Failure spacing is balanced above and below');
  assert.ok(parseFloat(spacing.precedingPadding) <= 12, 'The preceding message keeps its compact reading inset');
  assert.equal(spacing.nestedNotices, 0, 'Failure has one inset owner and no nested notice card');
  assert.ok(spacing.padding.every(value => value === '24px'), 'Failure has equal edge insets');
  assert.equal(spacing.overflow, false, 'Failure and Retry fit the viewport');
  await page.screenshot({ path: 'tmp/desktop/ui-polish-failure.png' });
  await audit(page, 'ui-polish-failure');
  const navigate = destination => rail.evaluate(destination => window.adaNavigation.select(destination), destination);
  await navigate('memory');
  const row = page.locator('.memory-result').first();
  await row.waitFor();
  await row.hover();
  const geometry = await row.evaluate(button => {
    const style = getComputedStyle(button), item = getComputedStyle(button.parentElement), list = getComputedStyle(button.closest('.memory-results'));
    return { radius: parseFloat(style.borderRadius), divider: parseFloat(item.borderBottomWidth), gap: parseFloat(list.rowGap), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert.ok(geometry.radius > 0 && geometry.divider === 0 && geometry.gap > 0, 'Rounded memory rows use spacing instead of conflicting divider lines');
  assert.equal(geometry.overflow, false);
  await page.screenshot({ path: 'tmp/desktop/ui-polish-memory.png' });
  await audit(page, 'ui-polish-memory');
  await navigate('tasks');
  await page.getByRole('heading', { name: 'Scheduled', exact: true }).waitFor();
  await page.getByText('No upcoming schedules.', { exact: true }).waitFor();
  assert.equal(await page.locator('.scheduled-work > .disclosure').count(), 0, 'Scheduled work is a visible section');
  await page.screenshot({ path: 'tmp/desktop/ui-polish-scheduled.png' });
  await audit(page, 'ui-polish-scheduled');
  await navigate('recovery');
  await page.getByRole('heading', { name: 'Server version', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Server version', exact: true }).count(), 0, 'Version information does not need an accordion');
  await page.screenshot({ path: 'tmp/desktop/ui-polish-recovery.png' });
  await audit(page, 'ui-polish-recovery');
  console.log('Failure spacing, rounded memory rows, visible schedules and version sections passed.');
}
