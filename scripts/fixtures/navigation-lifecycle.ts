import { app, BrowserWindow, protocol } from 'electron';
import { createNavigationWindow } from '../../apps/desktop/src/navigation-window.ts';
void (async () => {
  await app.whenReady();
  protocol.handle('ada', () => new Response('<!doctype html><title>Navigation lifecycle fixture</title><body>Navigation lifecycle fixture</body>', { headers: { 'Content-Type': 'text/html' } }));
  const owner = new BrowserWindow({ show: false, width: 680, height: 400 });
  await owner.loadURL('ada://app/index.html');
  owner.show();
  const baselineFocusListeners = owner.listenerCount('focus');
  const navigation = await createNavigationWindow(owner, async () => owner.hide(), () => true);
  Object.assign(globalThis, { navigationFixture: { owner, navigation, baselineFocusListeners } });
})();
