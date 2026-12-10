import test from 'node:test';
import assert from 'node:assert/strict';
import { dangerKey } from '../lib/slf.mjs';

const r = (level, elevation = null, period = 'all_day') => ({ level, period, elevation });

test('the same danger ratings give the same key, in any order', () => {
  assert.equal(dangerKey([r('considerable')]), dangerKey([r('considerable')]));
  assert.equal(dangerKey([r('moderate', { upperBound: '2200' }), r('considerable', { lowerBound: '2200' })]),
    dangerKey([r('considerable', { lowerBound: '2200' }), r('moderate', { upperBound: '2200' })]));
});

test('a different level, height band or time of day gives a different key', () => {
  assert.notEqual(dangerKey([r('considerable')]), dangerKey([r('moderate')]));
  assert.notEqual(dangerKey([r('considerable')]), dangerKey([r('considerable', { lowerBound: '2200' })]));
  assert.notEqual(dangerKey([r('considerable')]), dangerKey([r('considerable', null, 'later')]));
  assert.equal(dangerKey(undefined), '');
});
