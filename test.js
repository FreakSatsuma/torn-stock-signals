// Run with: node test.js
const assert = require('assert');
const { signal, backtest, parsePayout, bonusTotal, parseMoney, sharesFor, averageCost, findCollected } = require('./torn-stock-signals.user.js');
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
assert.deepEqual(['100k', '$1.5m', '2B', '250,000', '.5k', '', 'abc', '5kk', '-5', '1,5m', '1,50', '1,250.5k'].map(parseMoney), [1e5, 1.5e6, 2e9, 250000, 500, null, null, null, null, null, null, 1250500]);
assert.equal(sharesFor('buy', 1e5, 90), 1111);              // spends $99,990, never over
assert.equal(sharesFor('sell', 1e5, 90), 1113);             // 1,112 would leave $99,980 after the fee
assert.equal(sharesFor('sell', 99.9, 100), 1);

assert.equal(averageCost([{ shares: 100, price: 10 }, { shares: 300, price: 20 }]), 17.5);    // weighted by shares
assert.equal(averageCost([]), null);
const held = (id, ready, blocks = 1) => ({ id, perk: { ready, blocks } });
const after = findCollected([held(1, false), held(2, true), held(3, false), held(4, false, 2), { id: 5, perk: null }], { 1: 1, 2: 1, 3: 0, 4: 1, 5: 1 });
assert.deepEqual(after.got.map((s) => s.id), [1]);          // 4 changed size and 5 was sold, so neither counts
assert.deepEqual(after.seen, { 1: 0, 2: 1, 3: 0, 4: 0, 5: 0 });
assert.deepEqual(findCollected([held(1, false)], after.seen).got, []);    // counted once
console.log('all passed');
