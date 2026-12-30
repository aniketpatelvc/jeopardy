import assert from 'node:assert/strict';
import test from 'node:test';
import { addPoint, inkBox, INK_MAX, parseInk } from './ink.ts';

test('strokes are recorded on the pad, without needless points', () => {
  let ink = addPoint('', 10.4, 20.6, true);
  ink = addPoint(ink, 11, 21, false); // Too close to matter
  ink = addPoint(ink, 900, -5, false); // Off the edge
  ink = addPoint(ink, 50, 60, true);
  assert.equal(ink, '10,21 300,0;50,60');
  assert.deepEqual(parseInk(ink), [[[10, 21], [300, 0]], [[50, 60]]]);
  assert.deepEqual(parseInk(''), []);
});

test('a drawing stops growing at the limit the server accepts', () => {
  let ink = addPoint('', 0, 0, true);
  for (let i = 0; i < 5000; i++) ink = addPoint(ink, i % 2 ? 0 : 200, i % 100, false);
  assert.ok(ink.length <= INK_MAX && ink.length > INK_MAX - 10);
  assert.match(ink, /^[\d, ;]+$/);
});

test('the view closes in on the ink, but not on a dot', () => {
  assert.equal(inkBox('100,50 250,100'), '95 45 160 60');
  assert.equal(inkBox('100,50'), '55 32 90 36');
});
