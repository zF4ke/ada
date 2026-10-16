import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

export async function verifyDismissMotion({ desktop, page }) {
  await page.getByRole('button', { name: 'Keep Ada on top' }).click();
  await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 620), Number(process.env.ADA_MOTION_WIDTH ?? 680));
  await page.waitForTimeout(600);
  await desktop.evaluate(({ ipcMain }) => {
    const original = ipcMain._invokeHandlers.get('ada:fit');
    globalThis.dismissFits = [];
    ipcMain.removeHandler('ada:fit');
    ipcMain.handle('ada:fit', (...args) => { globalThis.dismissFits.push({ at: performance.now(), height: args[1] }); return original(...args); });
  });
  const reduced = process.argv.includes('--reduced-motion');
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches('[data-dismissing=true]')) globalThis.dismissAnimationStarts++;
      return animation;
    };
  });
  const results = [];
  for (const bulk of [false, true]) {
    await desktop.evaluate(() => { globalThis.dismissFits = []; });
    await page.evaluate(() => {
      globalThis.dismissFrames = []; globalThis.dismissRecording = true; globalThis.dismissAnimations = new WeakMap(); globalThis.dismissAnimationStarts = 0;
      const frame = at => {
        const rows = [...document.querySelectorAll('[data-dismissing=true]')];
        let restarted = false, animating = 0;
        for (const row of rows) {
          const animations = row.getAnimations(), animation = animations[0], previous = globalThis.dismissAnimations.get(row);
          animating += animations.filter(item => item.playState === 'running' || item.pending).length;
          if (animation) { if (previous && previous !== animation) restarted = true; globalThis.dismissAnimations.set(row, animation); }
        }
        globalThis.dismissFrames.push({ at, exiting: rows.length, animating, inert: rows.every(row => row.inert), restarted });
        if (globalThis.dismissRecording) requestAnimationFrame(frame);
      }; requestAnimationFrame(frame);
    });
    const before = await page.locator('.conversation-turn').count();
    if (bulk) await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).click();
    else await page.locator('.conversation-turn').last().getByRole('button', { name: 'Dismiss saved input', exact: true }).click();
    if (!reduced) await page.evaluate(() => { setTimeout(() => void window.ada.saveDraft('Fixture update during dismissal'), 70); });
    try { await page.waitForFunction(expected => document.querySelectorAll('.conversation-turn').length === expected, bulk ? 0 : before - 1); }
    catch (error) { console.error(await page.evaluate(() => ({ count: document.querySelectorAll('.conversation-turn').length, exiting: document.querySelectorAll('[data-dismissing=true]').length, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, animations: document.getAnimations().length }))); throw error; }
    await page.waitForTimeout(450);
    const frames = await page.evaluate(() => { globalThis.dismissRecording = false; return globalThis.dismissFrames; });
    const animationStarts = await page.evaluate(() => globalThis.dismissAnimationStarts);
    const fits = await desktop.evaluate(() => globalThis.dismissFits);
    const gaps = frames.slice(1).map((frame, index) => frame.at - frames[index].at);
    const animationGaps = gaps.filter((_, index) => frames[index].animating && frames[index + 1].animating);
    const firstExit = frames.findIndex(frame => frame.exiting);
    const sorted = gaps.slice().sort((a, b) => a - b);
    assert.ok(frames.every(frame => frame.inert), 'Exiting controls stay inert throughout the animation.');
    assert.ok(frames.every(frame => !frame.restarted), 'An unrelated state update does not restart the exit.');
    if (!reduced) assert.ok(animationGaps.length > 1, 'The collapse preserves intermediate rendered frames.');
    else {
      assert.equal(animationStarts, 0, 'Reduced motion does not start exit animations.');
      assert.ok(frames.every(frame => !frame.animating), 'Reduced motion has no active exit animations.');
    }
    const result = { bulk, reduced, animationStarts, width: await page.evaluate(() => innerWidth), before, fitCalls: fits.length, initialExitGap: firstExit > 0 ? gaps[firstExit - 1] : null, animationMaxGap: animationGaps.length ? Math.max(...animationGaps) : null, maxFrameGap: Math.max(...gaps), p95FrameGap: sorted[Math.floor(sorted.length * .95)], frameCount: frames.length, fits };
    results.push(result); console.log(JSON.stringify(result));
  }
  await mkdir('artifacts/audit-fixes', { recursive: true });
  await writeFile(`artifacts/audit-fixes/dismiss-motion-${process.env.ADA_MOTION_SAMPLE ?? 'latest'}.json`, JSON.stringify(results, null, 2));
  for (const result of results) assert.ok(result.fitCalls <= 3, `Dismissal should settle intrinsic sizing once, not retarget native bounds each frame: ${JSON.stringify(result)}`);
  assert.equal(await page.locator('[data-dismissing=true]').count(), 0, 'Exiting controls are removed after settling.');
}
