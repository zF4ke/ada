export {};

declare global {
  interface Window { adaSetup: {
    components(): Promise<{ installed: boolean; components: { client: boolean; server: boolean } }>;
    install(components: { client: boolean; server: boolean }): Promise<{ ok: boolean; error?: string; restartRequired?: boolean; components?: { client: boolean; server: boolean } }>;
    open(): Promise<void>; close(): Promise<void>; minimize(): Promise<void>;
    onProgress(callback: (progress: { percent: number; label: string }) => void): void;
  }; }
}

const button = document.querySelector<HTMLButtonElement>('#action')!;
const title = document.querySelector<HTMLElement>('#title')!;
const description = document.querySelector<HTMLElement>('#description')!;
const progress = document.querySelector<HTMLElement>('#progress')!;
const progressFill = document.querySelector<HTMLElement>('#progress-fill')!;
const statusLabel = document.querySelector<HTMLElement>('#status')!;
const error = document.querySelector<HTMLElement>('#error')!;
const version = new URLSearchParams(location.search).get('version') ?? '';
document.querySelector<HTMLElement>('#version')!.textContent = version ? `Version ${version}` : '';

let complete = false;
let restartRequired = false;
const client = document.querySelector<HTMLInputElement>('#component-client')!;
const server = document.querySelector<HTMLInputElement>('#component-server')!;
let componentState: 'loading' | 'ready' | 'failed' = 'loading';
async function loadComponents() {
  componentState = 'loading';
  button.disabled = true;
  client.disabled = true; server.disabled = true;
  button.textContent = 'Install Ada';
  error.hidden = true;
  try {
    const value = await window.adaSetup.components();
    client.checked = value.components.client; server.checked = value.components.server;
    document.querySelector('#component-heading')!.textContent = value.installed ? 'Choose what to update' : 'Choose what to install';
    componentState = 'ready';
    client.disabled = false; server.disabled = false;
    button.disabled = !client.checked && !server.checked;
  } catch {
    componentState = 'failed';
    error.textContent = 'Could not read the installed components. Try again.';
    error.hidden = false;
    button.textContent = 'Try again';
    button.disabled = false;
  }
}
void loadComponents();
for (const input of [client, server]) input.addEventListener('change', () => { button.disabled = componentState !== 'ready' || !client.checked && !server.checked; });
button.addEventListener('click', async () => {
  if (componentState === 'failed') { await loadComponents(); return; }
  if (componentState !== 'ready') return;
  if (complete) { if (restartRequired) await window.adaSetup.close(); else await window.adaSetup.open(); return; }
  button.disabled = true;
  button.textContent = 'Installing…';
  error.hidden = true;
  progress.hidden = false;
  statusLabel.textContent = 'Preparing the update';
  client.disabled = true; server.disabled = true;
  const result = await window.adaSetup.install({ client: client.checked, server: server.checked });
  if (result.ok) {
    complete = true;
    restartRequired = Boolean(result.restartRequired);
    title.textContent = restartRequired ? 'Ada is installed' : 'Ada is ready';
    description.textContent = restartRequired ? 'Restart Windows before opening Ada. An older Ada server is still running.' : 'Your notes, tasks and settings are where you left them.';
    progress.hidden = true;
    document.querySelector<HTMLElement>('#components')!.hidden = true;
    button.textContent = restartRequired ? 'Close setup' : (result.components?.client ?? client.checked) ? 'Open Ada' : 'Open server manager';
    button.disabled = false;
  } else {
    error.textContent = result.error ?? 'Installation failed.';
    error.hidden = false;
    client.disabled = false; server.disabled = false;
    button.textContent = 'Try again';
    button.disabled = false;
    progress.hidden = true;
  }
});
window.adaSetup.onProgress(({ percent, label }) => {
  progressFill.style.width = `${percent}%`;
  statusLabel.textContent = label;
  progress.setAttribute('aria-valuenow', String(percent));
});
document.querySelector('#close')!.addEventListener('click', () => void window.adaSetup.close());
document.querySelector('#minimize')!.addEventListener('click', () => void window.adaSetup.minimize());
