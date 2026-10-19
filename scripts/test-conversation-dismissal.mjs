import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada answer dismissal ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex'), now = new Date().toISOString();
const messages = Array.from({ length: 305 }, (_, index) => ({ kind: 'input.accepted', commandId: randomUUID(), sequence: index + 1,
  content: index === 0 ? 'Oldest retained note.' : `Saved note ${index}`, receivedAt: now, handling: 'handled' }));
const base = { ...fixture.snapshot.tasks[0], sourceCommandId: null, parentId: null, createdAt: now, updatedAt: now };
const completed = { ...base, id: randomUUID(), goal: 'Calculate the elapsed session from retained evidence and report the original start and end times. '.repeat(4) + '\nKeep the full instructions in this task thread.',
  continuation: { result: { summary: 'The independent needle answer is ready.\n\nThis is a retained standalone answer.', files: [] } } };
const failed = { ...base, id: randomUUID(), status: 'failed', goal: 'Failed standalone task', waitReason: 'Fixture failure needle', continuation: null };
const sourced = { ...base, id: randomUUID(), sourceCommandId: messages[0].commandId, goal: 'Old sourced task answer', continuation: { result: { summary: 'Old sourced result' } } };
const replied = { ...base, id: randomUUID(), sourceCommandId: messages.at(-1).commandId, goal: 'Reply already delivered', continuation: { result: { summary: 'Do not duplicate this answer.' } } };
fixture.snapshot.messages = messages;
fixture.snapshot.sequence = 306;
fixture.snapshot.tasks = [completed, failed, sourced, replied];
const originalTasks = structuredClone(fixture.snapshot.tasks), findings = [], receipts = [], threadReads = [];
fixture.snapshot.handling = messages.map(message => ({ commandId: message.commandId, revision: 1, status: 'handled', taskIds: [], consequences: [] }));
fixture.snapshot.handling.at(-1).taskReplies = [{ taskId: replied.id, ordinal: 0 }];
fixture.snapshot.handling.at(-1).consequences = [{ kind: 'reply', text: 'One delivered reply.', span: { start: 0, end: messages.at(-1).content.length, quote: messages.at(-1).content } }];
const server = createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/knowledge/insights') answer({ items: findings.filter(item => !receipts.includes(item.id)), nextCursor: null });
  else if (url.pathname === '/v1/knowledge/insights/ack') {
    let body = ''; for await (const chunk of req) body += chunk;
    const receipt = JSON.parse(body); assert.equal(receipt.kind, 'dismissed'); receipts.push(receipt.id); answer({});
  }
  else if (url.pathname === '/v1/conversation/page') {
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body), query = request.query?.toLowerCase() ?? '';
    const selected = messages.filter(message => (!request.included || request.included.includes(message.commandId)) &&
      !request.excluded?.includes(message.commandId) && (!request.before || message.sequence < request.before) &&
      (!query || message.content.toLowerCase().includes(query))).slice().reverse();
    const page = selected.slice(0, request.limit).reverse(), ids = new Set(page.map(message => message.commandId));
    answer({ ...fixture.snapshot, tasks: request.before ? undefined : fixture.snapshot.tasks, messages: page,
      handling: fixture.snapshot.handling.filter(item => ids.has(item.commandId)),
      history: { olderCursor: selected.length > request.limit ? page[0].sequence : null, pageSize: request.limit } });
  } else { if (url.pathname === '/v1/tasks/thread') threadReads.push(url.searchParams.get('id')); fixture.handle(req, res, url); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep my draft.', outbox: [], dismissed: messages.map(message => message.commandId),
  autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' }, shortcut: 'Control+Alt+Shift+F8' }));
await mkdir('artifacts/conversation-dismissal', { recursive: true });
const until = async check => { const deadline = Date.now() + 15_000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected dismissal fixture state.'); await new Promise(done => setTimeout(done, 25)); } };
let desktop;
async function launch() {
  const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'),
    args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  await backgroundDesktop(desktop);
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  return page;
}
const resize = width => desktop.evaluate(({ BrowserWindow }, width) => {
  BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').setSize(width, 620);
}, width);
try {
  let page = await launch();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const answers = () => page.locator('.conversation-content .task-finish-response');
  const row = (id, history = false) => page.locator(`${history ? '.dismissed-panel' : '.conversation-content'} .task-finish-response[data-task-id="${id}"]`);
  const clickAnswer = async (id, history = false) => {
    const answer = row(id, history); await answer.hover();
    await answer.getByRole('button', { name: history ? 'Restore to conversation' : 'Dismiss task answer', exact: true }).click();
  };
  const checkTaskLink = async (answer, task, keyboard = false) => {
    const link = answer.locator('.task-answer-origin');
    assert.equal(await link.getAttribute('title'), task.goal);
    const geometry = await link.evaluate(element => {
      const text = element.querySelector('span'), arrow = element.querySelector('.ui-icon');
      const style = getComputedStyle(element), textStyle = getComputedStyle(text);
      const box = element.getBoundingClientRect(), icon = arrow.getBoundingClientRect();
      return { whiteSpace: textStyle.whiteSpace, ellipsis: textStyle.textOverflow, clipped: text.scrollWidth > text.clientWidth,
        footerGap: element.closest('.ada-response').getBoundingClientRect().bottom - box.bottom,
        height: box.height, iconFits: icon.left >= box.left && icon.right <= box.right, family: style.fontFamily, size: style.fontSize };
    });
    assert.equal(geometry.whiteSpace, 'nowrap'); assert.equal(geometry.ellipsis, 'ellipsis');
    if (task.id === completed.id) assert.equal(geometry.clipped, true);
    assert.ok(geometry.height <= 32 && geometry.iconFits); assert.equal(geometry.size, '13px');
    assert.equal(geometry.footerGap, 8, 'The final task link has one compact inset above the next message divider.');
    await page.evaluate(() => document.activeElement?.blur()); await page.mouse.move(0, 0); await page.waitForTimeout(180);
    const rest = await link.evaluate(element => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor,
      muted: getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim(), radius: parseFloat(getComputedStyle(element).borderRadius) }));
    assert.equal(rest.background, 'rgba(0, 0, 0, 0)'); assert.equal(rest.radius, 8, 'Task links use the standard lightly rounded rectangle.');
    const expectedMuted = await link.evaluate(element => { const probe = document.createElement('span'); probe.style.color = 'var(--text-muted)'; element.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
    assert.equal(rest.color, expectedMuted);
    await link.screenshot({ path: `artifacts/conversation-dismissal/task-link-${await page.evaluate(() => innerWidth)}-rest.png` });
    await link.hover(); await page.waitForTimeout(180);
    const hoverBackground = await link.evaluate(element => getComputedStyle(element).backgroundColor);
    assert.notEqual(hoverBackground, rest.background);
    await link.screenshot({ path: `artifacts/conversation-dismissal/task-link-${await page.evaluate(() => innerWidth)}-hover.png` });
    await link.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); await page.mouse.move(0, 0); await page.waitForTimeout(180);
    assert.equal(await link.evaluate(element => getComputedStyle(element).backgroundColor), rest.background, 'Only hover fills the background; keyboard focus keeps an outline.');
    if (keyboard) { await link.focus(); await page.keyboard.press('Enter'); } else await link.click();
    const thread = page.getByRole('dialog', { name: 'Task thread', exact: true }); await thread.waitFor();
    assert.equal(await thread.locator('.task-thread-goal').textContent(), task.goal);
    await until(() => threadReads.includes(task.id));
    await page.keyboard.press('Escape'); await thread.waitFor({ state: 'hidden' });
    assert.equal(await link.evaluate(element => element === document.activeElement), true, 'Closing returns focus to the link.');
    return geometry;
  };
  await until(async () => await answers().count() === 2);
  assert.equal(await page.locator('.conversation-content .conversation-turn').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).isEnabled(), true);
  await page.evaluate(id => window.ada.dismissTask(id), completed.id);
  assert.equal(await answers().count(), 2, 'Hiding a task in Tasks leaves its message visible.');
  const typography = [];
  for (const width of [760, 460]) {
    await resize(width); await page.waitForTimeout(350);
    const button = row(completed.id).getByRole('button', { name: 'Dismiss task answer', exact: true });
    await button.focus();
    await until(async () => await button.evaluate(button => getComputedStyle(button.parentElement).opacity) === '1');
    typography.push(await row(completed.id).evaluate(element => {
      const read = node => { const style = getComputedStyle(node); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }; };
      return { body: read(element.querySelector('p')), author: read(element.querySelector('.response-author')), action: read(element.querySelector('button')) };
    }));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const bounds = await button.evaluate(button => ({ right: button.getBoundingClientRect().right, viewport: innerWidth }));
    assert.ok(bounds.right <= bounds.viewport - 20, 'Archive keeps the normal content gutter.');
    await page.screenshot({ path: `artifacts/conversation-dismissal/normal-${width}.png` });
    const linkType = await checkTaskLink(row(completed.id), completed, width === 460);
    assert.equal(linkType.family, typography.at(-1).body.family);
  }
  assert.deepEqual(typography[0], typography[1]); assert.equal(typography[0].body.size, '14px');
  await row(failed.id).getByRole('button', { name: 'Dismiss task answer', exact: true }).focus();
  await page.keyboard.press('Enter'); await until(async () => await answers().count() === 1);
  await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).click();
  await until(async () => await answers().count() === 0);
  assert.equal(await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).isDisabled(), true);
  let saved = JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8'));
  assert.deepEqual(saved.dismissedTaskAnswers, [failed.id, completed.id]);
  assert.deepEqual(saved.dismissedTasks, [completed.id]); assert.equal(saved.draft, 'Keep my draft.');
  await page.getByRole('button', { name: 'Show dismissed messages', exact: true }).click();
  const search = () => page.getByRole('searchbox', { name: 'Search dismissed messages', exact: true });
  await search().fill('independent needle'); await row(completed.id, true).waitFor();
  await until(async () => await page.locator('.dismissed-panel .task-finish-response').count() === 1);
  assert.equal(await page.getByText('No dismissed messages.', { exact: true }).count(), 0);
  assert.equal(await page.getByText('No matching messages.', { exact: true }).count(), 0);
  for (const width of [760, 460]) {
    await resize(width); await page.waitForTimeout(350);
    await row(completed.id, true).getByRole('button', { name: 'Restore to conversation', exact: true }).focus();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `artifacts/conversation-dismissal/history-${width}.png` });
    await checkTaskLink(row(completed.id, true), completed, width === 460);
  }
  await search().fill('fixture failure needle'); await row(failed.id, true).waitFor();
  assert.equal(await row(completed.id, true).count(), 0);
  await search().fill('absent'); await page.getByText('No matching messages.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await until(async () => await page.locator('.dismissed-panel .messages > li').count() === 20);
  const initialHistory = await page.locator('.dismissed-panel').evaluate(element => ({ remaining: element.scrollHeight - element.scrollTop - element.clientHeight, count: element.querySelectorAll('.messages > li').length }));
  assert.equal(initialHistory.count, 20); assert.ok(initialHistory.remaining < 2, 'Dismissed history opens at its latest entry.');
  assert.equal(await search().evaluate(element => { const box = element.getBoundingClientRect(), panel = element.closest('.dismissed-panel').getBoundingClientRect(); return box.top >= panel.top && box.bottom <= panel.bottom; }), true, 'Search remains visible at the bottom of history.');
  assert.equal(await page.locator(`.dismissed-panel .ada-response[data-task-id="${replied.id}"]`).count(), 1);
  const replyType = await page.locator(`.dismissed-panel .ada-response[data-task-id="${replied.id}"] p`).evaluate(element => {
    const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight };
  });
  assert.deepEqual(typography[0].body, replyType, 'Standalone answers match ordinary reply typography.');
  await checkTaskLink(page.locator(`.dismissed-panel .ada-response[data-task-id="${replied.id}"]`), replied, true);
  for (let attempt = 0; attempt < 20; attempt++) {
    const earlier = page.locator('.dismissed-panel .scroll-loader');
    if (!await earlier.count()) break;
    const cursor = await earlier.getAttribute('data-scroll-cursor');
    await earlier.scrollIntoViewIfNeeded();
    await until(async () => !await earlier.count() || await earlier.getAttribute('data-scroll-cursor') !== cursor);
  }
  await row(sourced.id, true).waitFor();
  await until(async () => await page.locator('.dismissed-panel .conversation-turn').count() === 300);
  assert.equal(await page.locator('.dismissed-panel .conversation-turn').count(), 300, 'History retains its bounded input window.');
  assert.equal(await row(replied.id, true).count(), 0, 'A delivered task reply has no duplicate standalone row.');
  assert.equal(await page.locator(`.dismissed-panel .ada-response[data-task-id="${replied.id}"]`).count(), 0, 'Answers leave history with inputs outside the retained window.');
  const unrelated = { ...base, id: randomUUID(), status: 'running', goal: 'Unrelated ongoing work', continuation: null };
  for (const client of fixture.clients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: 307, task: unrelated })}\n\n`);
  await until(() => page.evaluate(async id => (await window.ada.state()).snapshot.tasks.some(task => task.id === id), unrelated.id));
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.dismissed-panel .conversation-turn').count(), 300, 'Unrelated running-task events do not reset history pagination.');
  assert.equal(await row(sourced.id, true).count(), 1);
  await desktop.close(); desktop = undefined;
  page = await launch();
  assert.equal(await answers().count(), 0, 'Answer dismissal survives a full desktop reopen.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Show dismissed messages', exact: true }).click();
  await clickAnswer(completed.id, true);
  await until(async () => !await row(completed.id, true).count());
  await page.getByRole('button', { name: 'Show conversation', exact: true }).click(); await row(completed.id).waitFor();
  await clickAnswer(completed.id);
  await until(async () => await answers().count() === 0);
  assert.equal(await page.locator('[data-dismissing]').count(), 0, 'Reduced motion removes exiting answers.');
  await page.getByRole('button', { name: 'Show dismissed messages', exact: true }).click();
  await search().fill('oldest retained');
  const oldInput = page.locator(`.dismissed-panel [data-command-id="${messages[0].commandId}"]`);
  await oldInput.getByRole('button', { name: 'Restore to conversation', exact: true }).click();
  await page.getByRole('button', { name: 'Show conversation', exact: true }).click();
  await page.locator(`.conversation-content [data-command-id="${messages[0].commandId}"]`).waitFor();
  await row(sourced.id).waitFor();
  await page.locator(`.conversation-content [data-command-id="${messages[0].commandId}"]`).getByRole('button', { name: 'Dismiss saved input', exact: true }).click();
  await until(async () => !await row(sourced.id).count());
  saved = JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8'));
  assert.deepEqual(new Set(saved.dismissedTaskAnswers), new Set([completed.id, failed.id]));
  const insight = { id: randomUUID(), kind: 'connection', text: 'A retained dreaming finding.', taskId: randomUUID(), createdAt: now, evidence: [], triggerRecordIds: [] };
  findings.push(insight);
  const finding = page.locator(`.memory-insight[data-insight-id="${insight.id}"]`); await finding.waitFor();
  await finding.hover(); await finding.getByRole('button', { name: 'Dismiss insight', exact: true }).click();
  await until(async () => !await finding.count());
  const nextFinding = { ...insight, id: randomUUID(), text: 'A finding for bulk dismissal.' }; findings.push(nextFinding);
  await page.locator(`.memory-insight[data-insight-id="${nextFinding.id}"]`).waitFor();
  await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).click();
  await until(async () => !await page.locator('.memory-insight').count());
  assert.deepEqual(receipts, [insight.id, nextFinding.id]);
  assert.deepEqual(fixture.snapshot.tasks, originalTasks, 'No task mutation endpoint is used.');
  const extraAnswers = Array.from({ length: 30 }, (_, index) => ({ ...completed, id: randomUUID(), goal: `Paging standalone answer ${index}`,
    continuation: { result: { summary: `Retained standalone answer ${index}` } } }));
  fixture.snapshot.tasks.push(...extraAnswers);
  for (const [index, task] of extraAnswers.entries()) for (const client of fixture.clients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: 310 + index, task })}\n\n`);
  await until(() => page.evaluate(async id => (await window.ada.state()).snapshot.tasks.some(task => task.id === id), extraAnswers.at(-1).id));
  await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).click();
  await page.getByRole('button', { name: 'Show dismissed messages', exact: true }).click();
  await search().fill('paging standalone');
  await until(async () => await page.locator('.dismissed-panel .messages > li').count() === 20);
  assert.equal(await page.locator('.dismissed-panel').evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight < 2), true);
  const standaloneAnchor = await page.locator('.dismissed-panel').evaluate(element => {
    element.scrollTop = 0;
    const first = element.querySelector('.messages > li');
    return { id: first.dataset.taskId, top: first.getBoundingClientRect().top };
  });
  await until(async () => await page.locator('.dismissed-panel .messages > li').count() === 30);
  const retainedTop = await page.locator(`.dismissed-panel [data-task-id="${standaloneAnchor.id}"]`).evaluate(element => element.getBoundingClientRect().top);
  assert.ok(Math.abs(retainedTop - standaloneAnchor.top) < 2, 'Local answer paging preserves the current reading position.');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ standaloneIndividual: true, bulkWithNoInputs: true, reopen: true, historySearch: true, historyPagination: 305, retainedInputs: 300, initialHistoryEntries: 20, initialHistoryAtBottom: true,
    standaloneHistoryPagination: 30, restore: true, ordinaryInputs: true, memoryFindings: true, reducedMotion: true, taskExecutionUntouched: true, taskLinks: true, ellipsis: true, mutedTaskLinks: true, hoverBackground: true, footerGap: 8, cornerRadius: 8, keyboardThreadNavigation: true, typography, widths: [760, 460] }));
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
