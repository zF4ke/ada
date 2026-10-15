import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artifactImageWindowPolicy, artifactImageWindowSize } from '../apps/desktop/src/artifact-image-size.ts';

test('landscape image starts with image height plus actual viewer chrome instead of a fixed empty footer', () => {
  const size = artifactImageWindowSize({ width: 1600, height: 900 }, { width: 1920, height: 1080 });
  assert.equal(size.width, 560); assert.equal(size.height, 450);
  assert.ok(size.height < 580);
});

test('portrait and small image windows respect image proportions and display bounds', () => {
  const area = { width: 1280, height: 720 };
  const portrait = artifactImageWindowSize({ width: 500, height: 1600 }, area);
  const chrome = artifactImageWindowPolicy.headerHeight + artifactImageWindowPolicy.footerHeight + artifactImageWindowPolicy.verticalInset * 2;
  assert.equal(portrait.height, area.height); assert.equal(portrait.width, 360);
  const tiny = artifactImageWindowSize({ width: 1, height: 1 }, area);
  assert.equal(tiny.height, chrome + 1); assert.equal(tiny.width, 360);
  const narrow = artifactImageWindowSize({ width: 1600, height: 900 }, { width: 300, height: 500 });
  assert.equal(narrow.width, 300); assert.equal(narrow.minWidth, 300); assert.ok(narrow.height <= 500);
  assert.throws(() => artifactImageWindowSize({ width: 0, height: 1 }, area), /positive/);
});
