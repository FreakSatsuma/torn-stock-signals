// Run with: node test.js
const assert = require('assert');
const { signal, backtest, parsePayout, bonusTotal, parseMoney, sharesFor } = require('./torn-stock-signals.user.js');
const DAY = 86400, range = Array(5).fill([100, 110]).flat();

assert.equal(signal(range, 101, null).action, 'BUY');
assert.equal(signal(range, 105, null).action, 'HOLD');
assert.equal(signal(range, 109, null).action, 'HOLD');      // not owned, nothing to sell
assert.equal(signal(range, 109, 100).action, 'SELL');
assert.equal(signal(range, 109, 108).action, 'HOLD');       // a gain, but under 1% after the fee
assert.equal(signal(range, 109, 108, 0).action, 'SELL');    // minimum profit set to 0%
assert.equal(signal([100, 110], 100, null).action, 'NONE'); // too few prices
assert.equal(signal(Array(10).fill(100), 100, null).action, 'NONE');

const wave = Array.from({ length: 200 }, (_, d) => [d * DAY, 100 + Math.abs(d % 20 - 10)]);
assert(backtest(wave).rule > 0.3);
const falling = Array.from({ length: 100 }, (_, d) => [d * DAY, 200 - d]);
assert(backtest(falling).rule < 0);                         // open losses count
assert.equal(backtest(falling.slice(0, 10)), null);

assert.deepEqual(parsePayout('$1,000,000'), { cash: 1e6 });
assert.deepEqual(parsePayout('1x Drug Pack'), { qty: 1, item: 'Drug Pack' });
assert.deepEqual(parsePayout('100 energy'), {});
const log = [{ data: { money: 1e6 } }, { data: { item: { 5: 2 } } }, { data: { item: { 6: 1 } } }, { data: { energy: 100 } }];
assert.deepEqual(bonusTotal(log, { 5: 300 }), { count: 4, value: 1000600, unpriced: 2 });
assert.deepEqual(['100k', '$1.5m', '2B', '250,000', '.5k', '', 'abc', '5kk', '-5'].map(parseMoney), [1e5, 1.5e6, 2e9, 250000, 500, null, null, null, null]);
assert.equal(sharesFor('buy', 1e5, 90), 1111);              // spends $99,990, never over
assert.equal(sharesFor('sell', 1e5, 90), 1113);             // 1,112 would leave $99,980 after the fee
assert.equal(sharesFor('sell', 99.9, 100), 1);
console.log('all passed');
