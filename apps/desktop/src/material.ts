import { nativeTheme, type BrowserWindow } from 'electron';
import { release } from 'node:os';

/** Both native windows use the same material and system accessibility fallback. */
export function attachMaterial(view: BrowserWindow) {
  const update = () => {
    const supported = process.platform === 'win32' && Number(release().split('.')[2]) >= 22621;
    const glass = supported && !nativeTheme.prefersReducedTransparency && !nativeTheme.shouldUseHighContrastColors;
    view.setBackgroundMaterial(glass ? 'acrylic' : 'none');
    view.setBackgroundColor(glass ? '#00000000' : '#202329');
  };
  nativeTheme.themeSource = 'dark';
  update();
  nativeTheme.on('updated', update);
  view.on('closed', () => nativeTheme.off('updated', update));
}
