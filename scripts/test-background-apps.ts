import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';

type Window = { window: string; title: string; pid: number; processStartedAt: string };
type Control = { control: string; type: string; name: string; actions: string[]; x: number; y: number; width: number; height: number; state: { value?: string } };
async function main() {
  await rm('artifacts/background-workspace/apps-result.json', { force: true });
  const root = await mkdtemp(join(tmpdir(), 'Ada native apps '));
  const helper = resolve('dist/server/AdaBackground.exe'), owner = new BackgroundWorkspace(helper, 10000);
  const worker = new BackgroundWorkspace(helper, 10000, 'existing');
  try {
    const file = join(root, 'Ada native fixture.txt');
    await writeFile(file, '');
    const executable = join(process.env.LOCALAPPDATA!, 'Programs/Microsoft VS Code/Code.exe');
    await owner.launch(executable, ['--locale=en-US', file], root, root);
    console.log('VS Code launched in its owned job.');
    let target: Window | undefined;
    for (let i = 0; i < 150 && !target; i++) {
      target = ((await owner.request('windows')).value.windows as Window[]).find(window => window.title.includes('Ada native fixture'));
      if (!target) await delay(100);
    }
    assert.ok(target, 'The disposable VS Code instance must stay inside the private desktop/job.');
    console.log('VS Code private window found.');
    await worker.request('attach', { ...target, executable, observedAt: new Date().toISOString(), desktop: (await owner.request('identity')).value.desktop });
    await delay(1500);
    let inspected;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        inspected = await worker.request('inspect', { window: target.window });
        if ((inspected.value.controls as Control[]).some(control => control.type === 'ControlType.Edit' && control.actions.includes('setValue'))) break;
        await delay(300);
      }
      catch (error) { if (attempt === 9) throw error; await delay(300); }
    }
    assert.ok(inspected);
    await mkdir('artifacts/background-workspace', { recursive: true });
    await writeFile('artifacts/background-workspace/code-controls.json', JSON.stringify(inspected.value, null, 2));
    const controls = inspected.value.controls as Control[];
    console.log(JSON.stringify({ app: 'VS Code', privateWindow: true, controls: controls.length }));
    const edit = controls.find(control => control.type === 'ControlType.Edit' && control.actions.includes('setValue'));
    assert.ok(edit, 'VS Code exposes an editable accessibility control.');
    const marker = 'Ada native Café 日本語 😀';
    await worker.request('act', { window: target.window, observation: inspected.value.observation, control: edit.control, action: 'setValue', text: marker });
    await delay(250);
    inspected = await worker.request('inspect', { window: target.window });
    await writeFile('artifacts/background-workspace/code-after.json', JSON.stringify(inspected.value, null, 2));
    const semanticVerified = (inspected.value.controls as Control[]).some(control => control.state.value === marker);
    let semanticAfterMessageFocus = false;
    if (!semanticVerified) {
      const current = (inspected.value.controls as Control[]).find(control => control.name === edit.name && control.type === edit.type);
      assert.equal(current?.state.value, edit.state.value, 'Only an observed unchanged value permits trying another delivery method.');
      const surface = (inspected.value.controls as Control[]).find(control => control.type === 'ControlType.Group' && control.name === edit.name && control.height > 100);
      assert.ok(surface, 'The editor has visible application bounds even when its input element has none.');
      const before = await worker.request('capture', { window: target.window });
      await writeFile('artifacts/background-workspace/code-before.png', Buffer.from(before.value.png as string, 'base64'));
      const point = { x: Math.round(surface.x + 85), y: Math.round(surface.y + 12) };
      async function posted(action: string, extra: Record<string, unknown> = {}) {
        const frame = await worker.request('capture', { window: target!.window });
        const bounds = (frame.value.target as { bounds: { Left: number; Top: number } }).bounds;
        await worker.request('act', { window: target!.window, observation: frame.value.observation, action, delivery: 'windowMessage',
          x: point.x - bounds.Left, y: point.y - bounds.Top, ...extra });
        await delay(200);
      }
      await posted('click');
      const focused = await worker.request('inspect', { window: target.window });
      const focusedEdit = (focused.value.controls as Control[]).find(control => control.type === edit.type && control.name === edit.name);
      assert.ok(focusedEdit);
      await worker.request('act', { window: target.window, observation: focused.value.observation, control: focusedEdit.control, action: 'setValue', text: marker });
      await delay(250);
      inspected = await worker.request('inspect', { window: target.window });
      await writeFile('artifacts/background-workspace/code-focused.json', JSON.stringify(inspected.value, null, 2));
      semanticAfterMessageFocus = (inspected.value.controls as Control[]).some(control => control.state.value?.replace(/\r?\n$/, '') === marker);
      if (!semanticAfterMessageFocus) {
        assert.equal((inspected.value.controls as Control[]).find(control => control.type === edit.type && control.name === edit.name)?.state.value,
          focusedEdit.state.value, 'An uncertain value change must never trigger repeated text delivery.');
        await posted('text', { text: marker });
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        inspected = await worker.request('inspect', { window: target.window });
        if ((inspected.value.controls as Control[]).some(control => control.state.value?.replace(/\r?\n$/, '') === marker)) break;
        await delay(200);
      }
      await writeFile('artifacts/background-workspace/code-posted.json', JSON.stringify(inspected.value, null, 2));
    }
    assert.ok((inspected.value.controls as Control[]).some(control => control.state.value?.replace(/\r?\n$/, '') === marker), 'The application must expose the exact changed value.');
    const fileMenu = (inspected.value.controls as Control[]).find(control => control.type === 'ControlType.MenuItem' && control.name === 'File');
    assert.ok(fileMenu);
    await worker.request('act', { window: target.window, observation: inspected.value.observation, action: 'expand', control: fileMenu.control });
    await delay(200); inspected = await worker.request('inspect', { window: target.window });
    const save = (inspected.value.controls as Control[]).find(control => control.type === 'ControlType.MenuItem' && /^Save\s/.test(control.name) && !/All|As|Auto/.test(control.name));
    await writeFile('artifacts/background-workspace/code-menu.json', JSON.stringify(inspected.value, null, 2));
    assert.ok(save, 'The native File menu exposes Save.');
    await worker.request('act', { window: target.window, observation: inspected.value.observation, action: 'invoke', control: save.control });
    await delay(300); assert.equal(await readFile(file, 'utf8'), marker, 'Independent saved document must contain the exact text.');
    const frame = await worker.request('capture', { window: target.window });
    await writeFile('artifacts/background-workspace/code.png', Buffer.from(frame.value.png as string, 'base64'));
    await worker.close();
    assert.ok(((await owner.request('windows')).value.windows as Window[]).some(window => window.window === target!.window), 'The native application survives detach.');
    await writeFile('artifacts/background-workspace/apps-result.json', JSON.stringify({ code: { isolatedProfile: true, privateJobWindow: true,
      exactUnicodeValue: true, semanticVerified, semanticAfterMessageFocus, ownerProfilesUsed: false, globalInputSent: false, exactSavedDocument: true, survivesDetach: true } }, null, 2));
  } finally {
    await worker.close();
    await owner.close();
    assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), 'Ada native apps ')));
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
