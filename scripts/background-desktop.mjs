/** Keep a disposable Electron fixture outside the owner's work area and input focus. */
export async function backgroundDesktop(desktop) {
  await desktop.evaluate(async ({ app, BrowserWindow }) => {
    const prototype = BrowserWindow.prototype;
    const setBounds = prototype.setBounds;
    prototype.setBounds = function (bounds, animate) { return setBounds.call(this, { ...bounds, x: -30000, y: 0 }, animate); };
    prototype.focus = function () {};
    prototype.moveTop = function () {};
    prototype.show = prototype.showInactive;
    for (const window of BrowserWindow.getAllWindows()) {
      window.hide();
      window.webContents.setBackgroundThrottling(false);
      window.setFocusable(false);
      window.setBounds({ ...window.getBounds(), x: -30000, y: 0 });
    }
    for (let attempt = 0; !app.listenerCount('activate') && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    if (!app.listenerCount('activate')) throw Error('The disposable desktop did not finish initialization.');
    app.emit('activate');
  });
}
