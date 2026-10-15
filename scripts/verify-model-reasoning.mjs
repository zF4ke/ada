import { openModelView } from './model-view-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function verifyModelReasoning({ page, modelState, audit }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const model = 'z-ai/glm-5.3-flash';
  assert.deepEqual(modelState.catalog.find(entry => entry.id === model)?.reasoning?.supportedEfforts, ['low', 'high', 'max']);
  const pin = page.getByRole('button', { name: 'Keep Ada on top' });
  if (await pin.count()) await pin.click();
  if (!await page.locator('.model-panel').count()) await page.locator('.model-trigger').click();
  await openModelView(page, 'models');
  await page.getByRole('radio', { name: /GLM 5.3 Flash/ }).click();
  const reasoning = page.getByRole('combobox', { name: 'Reasoning', exact: true });
  await reasoning.waitFor();
  await reasoning.click();
  assert.deepEqual(await page.getByRole('option').allTextContents(), ['Provider default', 'Low', 'High', 'Maximum']);
  await page.getByRole('option', { name: 'High', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(async model => (await window.ada.models()).configuration.routes.find(route => route.model === model)?.reasoningEffort === 'high', model);
  await page.getByRole('listbox').waitFor({ state: 'detached' });
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/model-reasoning.png' });
  await audit(page, 'model-reasoning-selected');
  await reasoning.click();
  await page.getByRole('option', { name: 'Provider default', exact: true }).click();
  await page.waitForFunction(async model => {
    const route = (await window.ada.models()).configuration.routes.find(route => route.model === model);
    return route && !Object.hasOwn(route, 'reasoningEffort');
  }, model);
  await page.getByRole('radio', { name: /Free models/ }).click();
  await reasoning.waitFor({ state: 'detached' });
  console.log('Advertised reasoning choices, saved High effort, Provider default removal, and free-route restoration passed.');
}
