import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { hasRunningInstalledAda, type AdaProcess } from '../apps/desktop/src/setup/running-ada.ts';

const target = join('C:', 'Ada fixture', 'app');
const prepared = join('C:', 'Ada fixture', 'engine-releases', 'incoming', 'package', 'Ada.exe');
const setup = { pid: 100, executable: prepared };
const helper = (id: number, parent: number, path = prepared): AdaProcess => ({ Id: id, ParentId: parent, Path: path, ElectronChild: true });

test('a prepared Setup ignores only its own Electron helper tree', () => {
  assert.equal(hasRunningInstalledAda([helper(103, 102), helper(102, 100), { Id: 100, ParentId: 5, Path: prepared, ElectronChild: false }], target, setup), false);
});

test('a separate Ada still blocks installation even from the incoming engine package', () => {
  for (const other of [
    { Id: 200, ParentId: 5, Path: prepared, ElectronChild: false },
    helper(200, 199),
    { Id: 200, ParentId: 100, Path: prepared, ElectronChild: false },
    helper(200, 100, join(target, 'Ada.exe')),
    { Id: 200, ParentId: 5, Path: join('C:', 'Ada fixture', 'engine-releases', 'active', 'Ada.exe'), ElectronChild: false }
  ]) assert.equal(hasRunningInstalledAda([helper(102, 100), other], target, setup), true);
});
