export {};

declare global {
  interface Window { adaSetup: {
    components(): Promise<{ installed: boolean; components: { client: boolean; server: boolean }; sourceReview: import('./source-preservation.ts').SourceUpdateReview }>;
    merge(): Promise<{ ok: boolean; error?: string; commandId?: string; configured?: boolean }>;
    mergeStatus(): Promise<{ ok: boolean; error?: string; task?: import('../../../../packages/protocol/src/work.ts').Task; progress?: import('../../../../packages/protocol/src/work.ts').TaskProgress }>;
    mergeOpen(): Promise<{ ok: boolean; error?: string }>; mergeStop(): Promise<void>;
    sourceOpen(): Promise<void>; reviewOpen(): Promise<'replace' | null>; reviewChoice(mode: 'replace'): Promise<void>;
    preparePlugins(): Promise<import('../../../../packages/protocol/src/self-change.ts').SetupPluginPreparationState>;
    pluginPreparation(): Promise<import('../../../../packages/protocol/src/self-change.ts').SetupPluginPreparationState | null>;
    cancelPluginPreparation(): Promise<import('../../../../packages/protocol/src/self-change.ts').SetupPluginPreparationState | null>;
    reviewPluginPreparation(): Promise<void>;
    personalSource(input?: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceCommand): Promise<{ ok: boolean; error?: string; value?: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceState }>;
    createForkPage(): Promise<void>;
    install(components: { client: boolean; server: boolean }, mode: 'preserve' | 'replace'): Promise<{ ok: boolean; error?: string; restartRequired?: boolean; components?: { client: boolean; server: boolean } }>;
    open(): Promise<void>; close(): Promise<void>; minimize(): Promise<void>;
    onProgress(callback: (progress: { percent: number; label: string }) => void): void;
    onMergeProgress(callback: (progress: import('./merge-progress.ts').MergePreparationProgress) => void): void;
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
const panel = new URLSearchParams(location.search).get('panel');
document.body.dataset.panel = panel ?? 'install';
document.querySelector<HTMLElement>('#version')!.textContent = version ? `Version ${version}` : '';

let complete = false;
let restartRequired = false;
const client = document.querySelector<HTMLInputElement>('#component-client')!;
const server = document.querySelector<HTMLInputElement>('#component-server')!;
let componentState: 'loading' | 'ready' | 'failed' = 'loading';
let integrated = true;
const sourceChoice = document.querySelector<HTMLFieldSetElement>('#source-choice')!;
const mergeButton = document.querySelector<HTMLButtonElement>('#merge')!;
const mergeError = document.querySelector<HTMLElement>('#merge-error')!;
const mergeNotice = document.querySelector<HTMLElement>('#merge-result')!;
let mergePolling: ReturnType<typeof setInterval> | undefined;
const mergePreparation = document.querySelector<HTMLElement>('#merge-preparation')!;
const mergeStage = document.querySelector<HTMLElement>('#merge-stage')!;
const mergeProgress = document.querySelector<HTMLProgressElement>('#merge-progress')!;
const mergeDetail = document.querySelector<HTMLElement>('#merge-detail')!;
const preparePlugins = document.querySelector<HTMLButtonElement>('#plugin-prepare')!;
const cancelPlugins = document.querySelector<HTMLButtonElement>('#plugin-cancel')!;
const reviewPlugins = document.querySelector<HTMLButtonElement>('#plugin-review')!;
const pluginError = document.querySelector<HTMLElement>('#plugin-prepare-error')!;
let pluginPolling: ReturnType<typeof setInterval> | undefined;
let pluginReading = false;
function renderPluginPreparation(value: import('../../../../packages/protocol/src/self-change.ts').SetupPluginPreparationState | null) {
  const active = value?.status === 'checking' || value?.status === 'building';
  const ready = value?.status === 'ready';
  preparePlugins.disabled = active || ready;
  document.querySelector<HTMLElement>('#plugin-prepare-label')!.textContent = active ? 'Preparing update…' : ready ? 'Build verified' : 'Prepare compatible update';
  cancelPlugins.hidden = !active && !value?.pendingChange; cancelPlugins.disabled = false;
  cancelPlugins.textContent = active ? 'Cancel preparation' : 'Discard prepared changes';
  reviewPlugins.hidden = !ready;
  mergeButton.disabled = active;
  document.querySelector<HTMLElement>('#plugin-preparation')!.hidden = !value;
  document.querySelector<HTMLElement>('#plugin-stage')!.textContent = value?.progress?.detail ?? (ready ? 'Compatible build passed its checks. Review it before installing.' : value?.status === 'cancelled' ? 'Preparation cancelled. Your working version is unchanged.' : 'Checking retained packages and update source');
  const bar = document.querySelector<HTMLProgressElement>('#plugin-progress')!;
  const progress = value?.progress;
  if (ready) bar.value = 100;
  else if (progress?.totalBytes && progress.bytes !== undefined) bar.value = Math.min(100, progress.bytes / progress.totalBytes * 100);
  else bar.removeAttribute('value');
  document.querySelector<HTMLElement>('#plugin-detail')!.textContent = progress?.totalBytes ? `${((progress.bytes ?? 0) / 1024 ** 2).toFixed(1)} of ${(progress.totalBytes / 1024 ** 2).toFixed(1)} MB` : '';
  pluginError.hidden = !value?.error;
  pluginError.textContent = value?.error ?? '';
  if (!active) { clearInterval(pluginPolling); pluginPolling = undefined; }
}
async function refreshPluginPreparation() {
  if (pluginReading) return;
  pluginReading = true;
  try { renderPluginPreparation(await window.adaSetup.pluginPreparation()); }
  catch (failure) { pluginError.textContent = failure instanceof Error ? failure.message : 'Could not read preparation progress.'; pluginError.hidden = false; }
  finally { pluginReading = false; }
}
function pollPluginPreparation() { clearInterval(pluginPolling); pluginPolling = setInterval(() => void refreshPluginPreparation(), 1000); }
preparePlugins.addEventListener('click', async () => {
  preparePlugins.disabled = true; pluginError.hidden = true;
  try { renderPluginPreparation(await window.adaSetup.preparePlugins()); pollPluginPreparation(); }
  catch (failure) { preparePlugins.disabled = false; pluginError.textContent = failure instanceof Error ? failure.message : 'Could not prepare this update.'; pluginError.hidden = false; }
  document.querySelector('#plugin-preparation-view')!.scrollIntoView({ block: 'nearest' });
});
cancelPlugins.addEventListener('click', async () => {
  cancelPlugins.disabled = true;
  try { renderPluginPreparation(await window.adaSetup.cancelPluginPreparation()); }
  catch (failure) { cancelPlugins.disabled = false; pluginError.textContent = failure instanceof Error ? failure.message : 'Could not cancel preparation.'; pluginError.hidden = false; }
});
reviewPlugins.addEventListener('click', async () => {
  reviewPlugins.disabled = true;
  try { await window.adaSetup.reviewPluginPreparation(); }
  catch (failure) { reviewPlugins.disabled = false; pluginError.textContent = failure instanceof Error ? failure.message : 'Could not open the prepared update.'; pluginError.hidden = false; }
});
if (panel === 'review') { pollPluginPreparation(); void refreshPluginPreparation(); }
let preparing = false, preparationStarted = 0;
let preparationProgress: import('./merge-progress.ts').MergePreparationProgress | undefined;
function renderPreparation() {
  const value = preparationProgress;
  mergeStage.textContent = value?.label ?? 'Checking your adopted source';
  if (value?.percent !== undefined) mergeProgress.value = value.percent;
  else mergeProgress.removeAttribute('value');
  const elapsed = Math.floor((Date.now() - preparationStarted) / 1000);
  const duration = elapsed < 60 ? `${elapsed}s elapsed` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s elapsed`;
  const amount = value?.total ? `${(value.completed! / 1024 ** 2).toFixed(1)} of ${(value.total / 1024 ** 2).toFixed(1)} MB` : value?.percent !== undefined ? `${value.percent}%` : '';
  mergeDetail.textContent = [amount, duration].filter(Boolean).join(', ');
}
window.adaSetup.onMergeProgress(value => {
  if (!preparing) return;
  const changed = value.stage !== preparationProgress?.stage;
  preparationProgress = value; renderPreparation();
  if (changed) mergePreparation.scrollIntoView({ block: 'nearest' });
});
const modes = [...document.querySelectorAll<HTMLInputElement>('input[name="source-mode"]')];
const selectedMode = () => modes.find(input => input.checked)?.value === 'replace' ? 'replace' as const : 'preserve' as const;
let approvedMode: 'preserve' | 'replace' = 'preserve';
let includedUpdates: (import('./plugin-preservation.ts').BundledPluginUpdate & { namespace: import('./plugin-preservation.ts').PluginNamespace })[] = [];
function updateAction() {
  button.disabled = componentState !== 'ready' || !client.checked && !server.checked;
  button.textContent = !integrated && approvedMode !== 'replace' ? 'Review update' : 'Install Ada';
  document.querySelector<HTMLElement>('#merge-help')!.hidden = integrated || selectedMode() === 'replace';
  const included = includedUpdates.filter(update => (update.namespace === 'plugins' ? server : client).checked);
  document.querySelector<HTMLElement>('#bundled-update-list')!.replaceChildren(...included.map(update => {
    const row = document.createElement('li');
    row.textContent = `${update.name}: ${update.from.version} to ${update.to.version} (${update.namespace === 'plugins' ? 'server' : 'client'})`;
    return row;
  }));
  document.querySelector<HTMLElement>('#bundled-updates')!.hidden = !included.length || approvedMode === 'replace';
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
    includedUpdates = value.sourceReview.plugins?.namespaces.flatMap(item => (item.bundledUpdates ?? []).map(update => ({ ...update, namespace: item.namespace }))) ?? [];
    document.querySelector<HTMLElement>('#review-notice')!.hidden = integrated;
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
if (!panel) void loadComponents();
mergeButton.addEventListener('click', async () => {
  mergeButton.disabled = true;
  const controls = [...modes, document.querySelector<HTMLButtonElement>('#review-back')!, document.querySelector<HTMLButtonElement>('#close')!];
  controls.forEach(control => { control.disabled = true; });
  mergeButton.textContent = 'Preparing source…'; mergeError.hidden = true;
  preparing = true; preparationStarted = Date.now(); preparationProgress = undefined;
  mergeNotice.hidden = true; mergePreparation.hidden = false; renderPreparation();
  mergePreparation.scrollIntoView({ block: 'nearest' });
  const preparationClock = setInterval(renderPreparation, 1000);
  try {
    const result = await window.adaSetup.merge();
    if (!result.ok) throw new Error(result.error ?? 'The merge could not be requested.');
    mergeNotice.textContent = result.configured ? 'Ada is preparing the merge in a separate workspace. Review its tests and result before updating.' : 'Connect a model in the merge workspace, then try Merge with Ada again. Your installed Ada and data stay where they are.';
    mergeNotice.hidden = false;
    document.querySelector<HTMLElement>('#merge-workspace-actions')!.hidden = false;
    mergeButton.textContent = result.configured ? 'Merge running' : 'Try merge again';
    mergeButton.disabled = Boolean(result.configured);
    if (result.configured) { clearInterval(mergePolling); mergePolling = setInterval(() => void refreshMerge(), 2000); }
    mergeNotice.scrollIntoView({ block: 'nearest' });
  } catch (failure) {
    mergeError.textContent = failure instanceof Error ? failure.message : 'The merge could not be requested.';
    mergeError.hidden = false; mergeError.scrollIntoView({ block: 'nearest' });
    mergeButton.disabled = false; mergeButton.textContent = 'Try merge again';
  } finally { preparing = false; clearInterval(preparationClock); mergePreparation.hidden = true; controls.forEach(control => { control.disabled = false; }); }
});
async function refreshMerge() {
  const result = await window.adaSetup.mergeStatus();
  if (!result.ok) { clearInterval(mergePolling); document.querySelector<HTMLElement>('#merge-workspace-actions')!.hidden = true; mergeNotice.textContent = result.error ?? 'The merge workspace closed. Retry to reopen it.'; mergeButton.disabled = false; mergeButton.textContent = 'Try merge again'; return; }
  if (!result.task) return;
  const latest = result.task.waitReason ?? result.progress?.at(-1)?.text;
  mergeNotice.textContent = `${result.task.status}${latest ? `: ${latest}` : ''}. Open the merge workspace for details and questions.`;
  if (['completed', 'failed', 'stopped'].includes(result.task.status)) { clearInterval(mergePolling); mergeButton.disabled = false; mergeButton.textContent = 'Check merge again'; }
  else if (result.task.status === 'waiting') { mergeButton.disabled = false; mergeButton.textContent = 'Resume merge'; }
  else { mergeButton.disabled = true; mergeButton.textContent = 'Merge running'; }
}
document.querySelector('#merge-open')!.addEventListener('click', async () => {
  const result = await window.adaSetup.mergeOpen();
  if (!result.ok) { mergeError.textContent = result.error ?? 'The merge workspace could not open.'; mergeError.hidden = false; }
});
document.querySelector('#merge-stop')!.addEventListener('click', async () => {
  await window.adaSetup.mergeStop(); clearInterval(mergePolling); mergeButton.disabled = false; mergeButton.textContent = 'Resume merge';
  document.querySelector<HTMLElement>('#merge-workspace-actions')!.hidden = true;
  mergeNotice.textContent = 'Merge stopped. Its source and work history are retained. Retry to reopen the workspace.';
});
for (const input of [client, server]) input.addEventListener('change', updateAction);
for (const input of modes) input.addEventListener('change', () => {
  document.querySelector<HTMLElement>('#merge-help')!.hidden = selectedMode() === 'replace';
  document.querySelector<HTMLButtonElement>('#review-continue')!.hidden = selectedMode() !== 'replace';
  mergeButton.hidden = selectedMode() === 'replace';
  document.querySelector<HTMLElement>('#compatible-build')!.hidden = selectedMode() === 'replace';
});
document.querySelector('#review-continue')!.addEventListener('click', () => void window.adaSetup.reviewChoice('replace'));
button.addEventListener('click', async () => {
  if (componentState === 'failed') { await loadComponents(); return; }
  if (componentState !== 'ready') return;
  if (complete) { if (restartRequired) await window.adaSetup.close(); else await window.adaSetup.open(); return; }
  if (!integrated && approvedMode !== 'replace') {
    button.disabled = true;
    try { if (await window.adaSetup.reviewOpen() === 'replace') { approvedMode = 'replace'; document.querySelector<HTMLElement>('#review-notice')!.textContent = "Use this installer's version. Your previous source stays available for recovery."; } }
    finally { updateAction(); }
    return;
  }
  button.disabled = true;
  button.textContent = 'Installing…';
  error.hidden = true;
  progress.hidden = false;
  statusLabel.textContent = 'Preparing the update';
  client.disabled = true; server.disabled = true;
  sourceChoice.disabled = true;
  document.querySelector<HTMLButtonElement>('#personal-open')!.disabled = true;
  const result = await window.adaSetup.install({ client: client.checked, server: server.checked }, approvedMode);
  if (result.ok) {
    complete = true;
    restartRequired = Boolean(result.restartRequired);
    title.textContent = restartRequired ? 'Ada is installed' : 'Ada is ready';
    description.textContent = restartRequired ? 'Restart Windows before opening Ada. An older Ada server is still running.' : 'Your notes, tasks and settings are where you left them.';
    progress.hidden = true;
    document.querySelector<HTMLElement>('#components')!.hidden = true;
    sourceChoice.hidden = true;
    document.querySelector<HTMLElement>('#review-notice')!.hidden = true;
    document.querySelector<HTMLButtonElement>('#personal-open')!.disabled = false;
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
  repository.value = value.configuration.repository ?? ''; checkout.value = value.configuration.checkout ?? value.sourcePath ?? '';
  const detected = document.querySelector<HTMLElement>('#source-detected')!;
  detected.textContent = value.sourcePath ? `Ada source found on this PC: ${value.sourcePath}` : 'No editable source found. Ada can keep its managed source locally. Link a checkout or repository if you want to manage your own changes.';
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
async function readPersonal(input?: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceCommand) {
  const result = await window.adaSetup.personalSource(input);
  if (!result.ok || !result.value) throw new Error(result.error ?? 'Source settings could not be read.');
  return result.value;
}
document.querySelector('#personal-open')!.addEventListener('click', () => void window.adaSetup.sourceOpen());
function closePersonal() { if (!personalBusy) void window.adaSetup.close(); }
document.querySelector('#personal-back')!.addEventListener('click', closePersonal);
for (const input of personalInputs) input.addEventListener('change', personalFields);
document.querySelector('#create-fork-page')!.addEventListener('click', () => void window.adaSetup.createForkPage());
createFork.addEventListener('click', () => void personalAction(async () => applyPersonal(await readPersonal({ action: 'create-fork', name: forkName.value.trim() }))));
personalSave.addEventListener('click', () => void personalAction(async () => {
  applyPersonal(await readPersonal({ action: 'configure', mode: personalMode(), repository: personalMode() === 'local' ? null : repository.value, ...(checkout.value.trim() ? { checkout: checkout.value.trim() } : {}) }));
  personalBusy = false; closePersonal();
}));
if (panel === 'source') {
  manager.hidden = false;
  void personalAction(async () => applyPersonal(await readPersonal()));
} else if (panel === 'review') {
  sourceChoice.hidden = false;
  document.querySelector('#review-back')!.addEventListener('click', () => void window.adaSetup.close());
}
document.addEventListener('keydown', event => { if (panel && event.key === 'Escape' && !personalBusy) void window.adaSetup.close(); });
