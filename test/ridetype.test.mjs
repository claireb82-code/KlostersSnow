import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rate } from '../lib/ride.mjs';

// the page has its own copy of the day-type rules (it types the combined day from the average conditions): it must agree with rate()
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const src = html.slice(html.indexOf('/* ride-type:start'), html.indexOf('/* ride-type:end */'));
const typeFromInputs = new Function(`${src}\n return typeFromInputs;`)();

test('the page types a day exactly as rate() does, over a grid of conditions', () => {
  let n = 0;
  for (const fresh of [0, 3, 6, 20]) for (const older of [0, 3, 12]) for (const during of [0, 0.5, 2, 6, 12])
    for (const sun of [0, 0.3, 0.45, 0.6, 0.79, 0.8, 0.95]) for (const hi of [-8, 0, 2, 2.5, 5])
      for (const wind of [null, 5, 20, 28, 35, 45]) for (const gust of [null, 15, 45, 60, 80]) {
        const i = { fresh, older, during, sun, hi, wind, gust };
        assert.equal(typeFromInputs(i), rate(i).type, JSON.stringify(i));
        n++;
      }
  assert.ok(n > 10000);
});

test('Thursday-like day: no snow, half sun, light wind is Mixed light, not Bluebird', () => {
  assert.equal(typeFromInputs({ fresh: 0, older: 0, during: 0, sun: 0.53, hi: -1.1, wind: 11, gust: 37 }), 'Mixed light');
});
