import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCapacity, suggestCapacity, total } from '../src/capacity.js';

test('figures are read with separators and refused when unclear', () => {
  assert.equal(parseCapacity('1,000'), 1000);
  assert.equal(parseCapacity(' 99.5 '), 99.5);
  assert.equal(parseCapacity(''), null);
  for (const bad of ['-5', '100MW', '1e9', 'abc']) assert.throws(() => parseCapacity(bad));
});
test('background figures are offered only when unambiguous', () => {
  assert.deepEqual(suggestCapacity('Hybrid bid, 400MWac solar + 800MWh BESS'), { mwac: 400, mwh: 800 });
  assert.deepEqual(suggestCapacity('500MWac + 1,000MWh, Bahau'), { mwac: 500, mwh: 1000 });
  assert.deepEqual(suggestCapacity('100MWac, 130 MWp'), { mwac: 100, mwp: 130 });
  assert.deepEqual(suggestCapacity('60MW project'), { mwac: 60 });
  assert.equal(suggestCapacity('costing at 100 and 200MWac'), null);
  assert.equal(suggestCapacity('options of 100MW and 200MW'), null);
  assert.equal(suggestCapacity('no figures'), null);
});
test('totals ignore blanks', () => assert.equal(total([{ mwac: 1.5 }, {}, { mwac: null }, { mwac: 2 }], 'mwac'), 3.5));
