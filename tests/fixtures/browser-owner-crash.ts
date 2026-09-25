import { join } from 'node:path';
import { launchOwnedBrowser } from '../../apps/server/src/work/browser-owner.ts';

async function main() {
  const owned = await launchOwnedBrowser(join(__dirname, 'browser-host.cjs'), join(__dirname, 'AdaJob.exe'));
  const context = await owned.browser.newContext(), page = await context.newPage();
  await page.goto(process.argv[2]!);
  process.stdout.write('ready\n');
}
void main().catch(() => { process.exitCode = 1; });
