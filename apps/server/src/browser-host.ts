import { chromium } from 'playwright-core';

// The Windows job owns this process and every browser descendant before launch.
async function main() {
  const server = await chromium.launchServer({ channel: 'msedge', headless: !process.argv.includes('--owner-visible'), host: '127.0.0.1', port: 0 });
  process.stdout.write(JSON.stringify({ endpoint: server.wsEndpoint() }) + '\n');
}
void main().catch(() => { process.stderr.write('The managed browser could not start.\n'); process.exitCode = 1; });
