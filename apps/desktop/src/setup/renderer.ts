export {};

declare global {
  interface Window { adaSetup: {
    components(): Promise<{ installed: boolean; components: { client: boolean; server: boolean }; sourceReview: { integrated: boolean } }>;
    merge(): Promise<{ ok: boolean; error?: string; commandId?: string }>;
    personalSource(input?: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceCommand): Promise<import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceState>;
    createForkPage(): Promise<void>;
    install(components: { client: boolean; server: boolean }, mode: 'preserve' | 'replace'): Promise<{ ok: boolean; error?: string; restartRequired?: boolean; components?: { client: boolean; server: boolean } }>;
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
let integrated = true;
const sourceChoice = document.querySelector<HTMLFieldSetElement>('#source-choice')!;
const mergeButton = document.querySelector<HTMLButtonElement>('#merge')!;
const modes = [...document.querySelectorAll<HTMLInputElement>('input[name="source-mode"]')];
const selectedMode = () => modes.find(input => input.checked)?.value === 'replace' ? 'replace' as const : 'preserve' as const;
function updateAction() {
  button.disabled = componentState !== 'ready' || !client.checked && !server.checked || !integrated && selectedMode() === 'preserve';
  document.querySelector<HTMLElement>('#merge-help')!.hidden = integrated || selectedMode() === 'replace';
}
async function loadComponents() {
  componentState = 'loading';
  button.disabled = true;
  client.disabled = true; server.disabled = true;
  button.textContent = 'Install Ada';
  error.hidden = true;
  try {
    const value = await window.adaSetup.components();
    integrated = value.sourceReview.integrated;
    sourceChoice.hidden = integrated;
    client.checked = value.components.client; server.checked = value.components.server;
    document.querySelector('#component-heading')!.textContent = value.installed ? 'Choose what to update' : 'Choose what to install';
    componentState = 'ready';
    client.disabled = false; server.disabled = false;
    updateAction();
  } catch (failure) {
    componentState = 'failed';
    error.textContent = failure instanceof Error ? failure.message : 'Could not read the installed components and source. Try again.';
    error.hidden = false;
    button.textContent = 'Try again';
    button.disabled = false;
  }
}
void loadComponents();
mergeButton.addEventListener('click', async () => {
  mergeButton.disabled = true; sourceChoice.disabled = true;
  mergeButton.textContent = 'Preparing source…'; error.hidden = true;
  try {
    const result = await window.adaSetup.merge();
    if (!result.ok) throw new Error(result.error ?? 'The merge could not be requested.');
    const notice = document.querySelector<HTMLElement>('#merge-result')!;
    notice.textContent = 'Request received by Ada. Follow its progress in the conversation and review the tested result before updating.';
    notice.hidden = false;
    mergeButton.textContent = 'Merge requested';
    notice.scrollIntoView({ block: 'nearest' });
  } catch (failure) {
    error.textContent = failure instanceof Error ? failure.message : 'The merge could not be requested.';
    error.hidden = false; error.scrollIntoView({ block: 'nearest' });
    mergeButton.disabled = false; mergeButton.textContent = 'Try merge again';
  } finally { sourceChoice.disabled = false; }
});
for (const input of [client, server, ...modes]) input.addEventListener('change', updateAction);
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
  sourceChoice.disabled = true;
  document.querySelector<HTMLButtonElement>('#personal-open')!.disabled = true;
  const result = await window.adaSetup.install({ client: client.checked, server: server.checked }, selectedMode());
  if (result.ok) {
    complete = true;
    restartRequired = Boolean(result.restartRequired);
    title.textContent = restartRequired ? 'Ada is installed' : 'Ada is ready';
    description.textContent = restartRequired ? 'Restart Windows before opening Ada. An older Ada server is still running.' : 'Your notes, tasks and settings are where you left them.';
    progress.hidden = true;
    document.querySelector<HTMLElement>('#components')!.hidden = true;
    sourceChoice.hidden = true;
    document.querySelector<HTMLElement>('#personal-open')!.hidden = true;
    button.textContent = restartRequired ? 'Close setup' : (result.components?.client ?? client.checked) ? 'Open Ada' : 'Open server manager';
    button.disabled = false;
  } else {
    error.textContent = result.error ?? 'Installation failed.';
    error.hidden = false;
    client.disabled = false; server.disabled = false;
    sourceChoice.disabled = false;
    document.querySelector<HTMLButtonElement>('#personal-open')!.disabled = false;
    button.textContent = 'Try again';
    updateAction();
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

const manager = document.querySelector<HTMLElement>('#source-manager')!;
const personalInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="personal-mode"]')];
const repository = document.querySelector<HTMLInputElement>('#personal-url')!;
const checkout = document.querySelector<HTMLInputElement>('#personal-checkout')!;
const forkName = document.querySelector<HTMLInputElement>('#personal-name')!;
const personalError = document.querySelector<HTMLElement>('#personal-error')!;
const personalSave = document.querySelector<HTMLButtonElement>('#personal-save')!;
const createFork = document.querySelector<HTMLButtonElement>('#create-fork-cli')!;
let githubCli = false, personalBusy = false;
const personalMode = () => personalInputs.find(input => input.checked)?.value as 'local' | 'manual' | 'github-cli' ?? 'local';
function personalFields() {
  document.querySelector<HTMLElement>('#personal-remote')!.hidden = personalMode() === 'local';
  document.querySelector<HTMLElement>('#personal-cli')!.hidden = personalMode() !== 'github-cli';
  createFork.disabled = personalBusy || !githubCli;
}
function applyPersonal(value: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceState) {
  personalInputs.forEach(input => { input.checked = input.value === value.configuration.mode; });
  repository.value = value.configuration.repository ?? ''; checkout.value = value.configuration.checkout ?? '';
  githubCli = value.githubCli;
  document.querySelector<HTMLElement>('#personal-cli-help')!.textContent = githubCli ? 'Uses your existing GitHub CLI sign-in.' : 'Install GitHub CLI and run gh auth login, or choose Fork URL.';
  personalFields();
}
async function personalAction(action: () => Promise<void>) {
  personalBusy = true; personalSave.disabled = true; personalError.hidden = true;
  for (const input of [...personalInputs, repository, checkout, forkName]) input.disabled = true;
  createFork.disabled = true;
  try { await action(); }
  catch (failure) { personalError.textContent = failure instanceof Error ? failure.message : 'Personal source is unavailable.'; personalError.hidden = false; personalError.scrollIntoView({ block: 'nearest' }); }
  finally { personalBusy = false; personalSave.disabled = false; for (const input of [...personalInputs, repository, checkout, forkName]) input.disabled = false; personalFields(); }
}
document.querySelector('#personal-open')!.addEventListener('click', () => {
  manager.hidden = false; document.querySelector<HTMLElement>('.setup-actions')!.hidden = true;
  void personalAction(async () => applyPersonal(await window.adaSetup.personalSource()));
});
function closePersonal() { if (personalBusy) return; manager.hidden = true; document.querySelector<HTMLElement>('.setup-actions')!.hidden = false; document.querySelector<HTMLButtonElement>('#personal-open')!.focus(); }
document.querySelector('#personal-back')!.addEventListener('click', closePersonal);
for (const input of personalInputs) input.addEventListener('change', personalFields);
document.querySelector('#create-fork-page')!.addEventListener('click', () => void window.adaSetup.createForkPage());
createFork.addEventListener('click', () => void personalAction(async () => applyPersonal(await window.adaSetup.personalSource({ action: 'create-fork', name: forkName.value.trim() }))));
personalSave.addEventListener('click', () => void personalAction(async () => {
  applyPersonal(await window.adaSetup.personalSource({ action: 'configure', mode: personalMode(), repository: personalMode() === 'local' ? null : repository.value, ...(checkout.value.trim() ? { checkout: checkout.value.trim() } : {}) }));
  personalBusy = false; closePersonal();
}));
