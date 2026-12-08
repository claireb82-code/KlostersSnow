import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastKey } from '../lib/forecast.mjs';

test('the 11 live sources come down to four forecasts', () => {
  const ids = ['ms_village', 'ms_wfj', 'ms_weissfluh', 'ms_madrisahorn', 'om_ecmwf_1743', 'om_icon_1743', 'om_ecmwf_2286', 'om_icon_2286', 'om_ecmwf_2844', 'om_icon_2844', 'mn_2286'];
  assert.deepEqual([...new Set(ids.map(forecastKey))].sort(), ['ecmwf', 'icon', 'meteoswiss', 'metno']);
  assert.equal(forecastKey('something_new'), 'something_new');
});
