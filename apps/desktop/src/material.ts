import { nativeTheme, type BrowserWindow } from 'electron';
import { release } from 'node:os';
import type { ThemeState } from '../../../packages/protocol/src/theme.ts';

let theme: ThemeState = { selection: null, theme: null };
const materials = new Set<() => void>();
export function setMaterialTheme(value: ThemeState) {
  theme = value;
  nativeTheme.themeSource = value.theme?.appearance ?? 'dark';
  for (const update of materials) update();
}

function opaqueColor(value: string | undefined) {
  if (!value) return '#0c1010';
  return value.length === 4 || value.length === 5 ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}` : value.slice(0, 7);
}

/** Both native windows use the same material and system accessibility fallback. */
export function attachMaterial(view: BrowserWindow) {
  const update = () => {
    const supported = process.platform === 'win32' && Number(release().split('.')[2]) >= 22621;
    const glass = supported && !nativeTheme.prefersReducedTransparency && !nativeTheme.shouldUseHighContrastColors;
    view.setBackgroundMaterial(glass ? 'acrylic' : 'none');
    view.setBackgroundColor(glass ? '#00000000' : opaqueColor(theme.theme?.tokens['--surface-opaque']));
  };
  nativeTheme.themeSource = theme.theme?.appearance ?? 'dark';
  materials.add(update);
  update();
  nativeTheme.on('updated', update);
  view.on('closed', () => { materials.delete(update); nativeTheme.off('updated', update); });
}
