import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mkdir, writeFile } from 'node:fs/promises';
import { Icon, type IconName } from '../apps/desktop/src/renderer/design-system/components.tsx';

const icons: [string, IconName, string][] = [
  ['memory', 'connections', '#a78bfa'], ['tasks', 'tasks', '#60a5fa'],
  ['computer', 'window', '#38bdf8'], ['screen', 'screen', '#2dd4bf'],
  ['interactive', 'costs', '#fbbf24'], ['plugins', 'puzzle', '#c084fc'],
  ['files', 'document', '#60a5fa'], ['browser', 'expand', '#2dd4bf'],
  ['discord', 'group', '#818cf8'], ['calendar', 'clock', '#60a5fa'],
  ['media', 'image', '#fb923c'], ['history', 'history', '#a78bfa'],
  ['models', 'model', '#34d399'], ['devices', 'devices', '#38bdf8'],
  ['settings', 'settings', '#94a3b8'], ['source', 'git-branch', '#f472b6'],
];
await mkdir('docs/images/feature-icons', { recursive: true });
for (const [file, name, stroke] of icons) {
  const svg = renderToStaticMarkup(createElement(Icon, { name }))
    .replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" `);
  await writeFile(`docs/images/feature-icons/${file}.svg`, svg + '\n');
}
console.log(`Generated ${icons.length} README icons from Ada's icon family.`);
