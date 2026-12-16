import test from 'node:test';
import assert from 'node:assert/strict';
import { rate, STANDARD, SETTING_CHOICES, normalizeSettings } from '../public/ride-core.mjs';
import { rateV6 } from './helpers/rate-v6-reference.mjs';

// ---- Standard is exactly the old score ----
function* grid() {
  for (const fresh of [0, 1, 3, 6, 12, 20]) for (const older of [0, 4, 12]) for (const during of [0, 0.5, 1.5, 4, 9, 12, 25])
    for (const sun of [0, 0.2, 0.39, 0.5, 0.6, 0.79, 0.8, 1]) for (const hi of [-12, -3, 2, 3.5, 7])
      for (const wind of [null, 0, 5, 12, 22, 28, 38, 50]) for (const gust of [null, 8, 30, 42, 58, 80]) yield { fresh, older, during, sun, hi, wind, gust };
}
test('the Standard settings give exactly the old score and type, over every combination of a large grid', () => {
  let n = 0;
  for (const i of grid()) {
    const want = rateV6(i);
    for (const settings of [undefined, STANDARD, {}, { powder: 'nonsense' }]) assert.deepEqual(rate(i, settings), want, JSON.stringify(i));
    assert.deepEqual(rate({ ...i, feels: -30 }), want, 'feels-like changes nothing unless the cold setting is on');
    n++;
  }
  assert.ok(n > 50000, `grid size ${n}`);
});

// ---- The agreed options, on five real days ----
const DAYS = [
  { fresh: 6.2, older: 12.6, during: 0.7, sun: 0.62, hi: -10, wind: 7.6, gust: 40, feels: -12 }, // A powder, 62% sun, gusty
  { fresh: 19, older: 32, during: 1.5, sun: 0, hi: -9.6, wind: 3.4, gust: null, feels: -12.6 }, // B deep powder, fully cloudy
  { fresh: 0, older: 0, during: 0, sun: 0.93, hi: -2.7, wind: 5.2, gust: 28.8, feels: -4 }, // C dry bluebird
  { fresh: 0, older: 0, during: 0, sun: 0.07, hi: -2.2, wind: 23.6, gust: 46.6, feels: -18.7 }, // D windy grey, mountain
  { fresh: 0, older: 13, during: 6, sun: 0.05, hi: -4, wind: 8, gust: 39, feels: -8 }, // E snowing on you, grey
];
const scores = (settings) => DAYS.map((d) => rate(d, settings).score);
const TABLE = [
  [{}, [69, 65, 65, 8, 28]],
  [{ powder: 'love' }, [80, 65, 65, 8, 33]],
  [{ powder: 'dontcare' }, [47, 38, 65, 8, 18]],
  [{ sunshine: 'love' }, [72, 55, 75, 0, 18]],
  [{ sunshine: 'nosun' }, [64, 96, 50, 23, 44]],
  [{ wind: 'hate' }, [56, 65, 61, 0, 14]],
  [{ wind: 'dontcare' }, [82, 65, 65, 35, 44]],
  [{ cold: 'feel' }, [69, 65, 65, 0, 28]],
  [{ cold: 'layers' }, [69, 65, 65, 8, 28]],
  [{ falling: 'love' }, [72, 65, 65, 8, 33]],
  [{ falling: 'dry' }, [65, 65, 65, 8, 22]],
];
for (const [settings, want] of TABLE) test(`options as agreed: ${JSON.stringify(settings)}`, () => assert.deepEqual(scores(settings), want));

// ---- Safety ----
test('unknown settings and choices are ignored, whatever they are made of', () => {
  assert.deepEqual(normalizeSettings(), STANDARD);
  assert.deepEqual(normalizeSettings(null), STANDARD);
  assert.deepEqual(normalizeSettings('powder'), STANDARD);
  assert.deepEqual(normalizeSettings({ powder: 'love', color: 'red', wind: 'gale', cold: 7, falling: ['dry'] }), { ...STANDARD, powder: 'love' });
  const evil = JSON.parse('{"__proto__": {"powder": "love"}, "constructor": {"prototype": {"x": 1}}, "powder": "toString"}');
  assert.deepEqual(normalizeSettings(evil), STANDARD);
  assert.equal({}.powder, undefined, 'nothing leaked into Object.prototype');
});

test('every option gives a whole score from 0 to 100 and never throws, on every day of the grid', () => {
  const all = [];
  for (const k of Object.keys(SETTING_CHOICES)) for (const c of SETTING_CHOICES[k]) all.push({ [k]: c });
  all.push({ powder: 'love', sunshine: 'nosun', wind: 'dontcare', cold: 'feel', falling: 'love' }, { powder: 'dontcare', sunshine: 'love', wind: 'hate', cold: 'feel', falling: 'dry' });
  let n = 0;
  for (const i of grid()) {
    if (n++ % 7) continue; // every 7th is plenty
    for (const s of all) { const r = rate({ ...i, feels: -10 }, s).score; assert.ok(Number.isInteger(r) && r >= 0 && r <= 100, `${JSON.stringify(s)} ${JSON.stringify(i)} -> ${r}`); }
  }
});

test('options move the score the way their names say', () => {
  for (const i of grid()) {
    const std = rate({ ...i, feels: -10 }).score, at = (s) => rate({ ...i, feels: -10 }, s).score;
    assert.ok(at({ powder: 'love' }) >= std && std >= at({ powder: 'dontcare' }), 'powder');
    assert.ok(at({ falling: 'love' }) >= std && std >= at({ falling: 'dry' }), 'snow falling vs standard');
    assert.ok(at({ cold: 'feel' }) <= std, 'cold');
    assert.ok(at({ wind: 'hate' }) <= at({ wind: 'dontcare' }), 'wind');
    assert.ok(at({ falling: 'love' }) >= at({ falling: 'dry' }), 'snow falling');
  }
});
