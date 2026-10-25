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
  const reasoning = page.getByRole('group', { name: 'Reasoning tiers', exact: true });
  await reasoning.waitFor();
  assert.deepEqual(await reasoning.getByRole('button').allTextContents(), ['Default', 'Low', 'High', 'Max']);
  await reasoning.getByRole('button', { name: 'Low', exact: true }).click();
  await page.waitForFunction(async model => (await window.ada.models()).configuration.routes.find(route => route.model === model)?.reasoningEffort === 'low', model);
  await reasoning.getByRole('button', { name: 'Low', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(async model => (await window.ada.models()).configuration.routes.find(route => route.model === model)?.reasoningEffort === 'high', model);
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/model-reasoning.png' });
  await audit(page, 'model-reasoning-selected');
  await reasoning.getByRole('button', { name: 'Provider default', exact: true }).click();
  await page.waitForFunction(async model => {
    const route = (await window.ada.models()).configuration.routes.find(route => route.model === model);
    return route && !Object.hasOwn(route, 'reasoningEffort');
  }, model);
  await page.getByRole('radio', { name: /Free models/ }).click();
  await reasoning.waitFor({ state: 'detached' });
  modelState.openRouterModels = [{ id: 'example/custom-model', name: 'Custom model', free: false, modalities: ['text'], price: { input: .000001, output: .000002, baseFree: false, other: {} } }];
  await page.getByRole('button', { name: 'Add OpenRouter model', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Add OpenRouter model', exact: true });
  await browser.getByRole('searchbox').fill('custom-model');
  await browser.getByRole('button', { name: /Custom model/ }).click();
  await browser.waitFor({ state: 'detached' });
  await page.getByRole('radio', { name: /example\/custom-model/ }).waitFor();
  assert.equal(modelState.configuration.selected, 'example/custom-model');
  assert.deepEqual(modelState.configuration.routes.find(route => route.model === 'example/custom-model'), { model: 'example/custom-model', providers: [], charging: 'paid', providerSelection: 'automatic' });
  console.log('Advertised reasoning choices, saved High effort, Provider default removal, and free-route restoration passed.');
}
