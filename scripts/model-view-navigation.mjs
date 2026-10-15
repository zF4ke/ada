export async function openModelView(page, view) {
  if (view === 'settings') {
    await page.evaluate(() => window.ada.navigate('settings'));
    await page.getByRole('dialog', { name: 'Settings', exact: true }).waitFor();
    return;
  }
  if (await page.getByRole('dialog', { name: 'Settings', exact: true }).count()) {
    await page.locator('.model-trigger').click();
    await page.locator('.model-panel').waitFor({ state: 'detached' });
  }
  if (!await page.locator('.model-panel').count()) await page.locator('.model-trigger').click();
  await page.getByRole('dialog', { name: 'Models', exact: true }).waitFor();
}
