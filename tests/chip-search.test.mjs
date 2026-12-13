import test from 'node:test';
import assert from 'node:assert/strict';
import { calculator as c } from './chip-test-helpers.mjs';

const manual = (chipValues, inventory, buyIn, small, big) => ({
  ...c.COLOR_CONFIG, players: 2, automatic: false, autoValues: false, chipValues, inventory, buyIn, small, big
});
const first = input => c.recommend(input)[0].result;

test('a short exact deal cannot suppress the longer stacks needed to open', () => {
  const result = first({ ...c.DEFAULT_CONFIG, players: 2, pointValue: 100, equivalence: 'manual',
    automatic: false, buyIn: 2500, small: 100, big: 200, inventory: [45,1,1,0,0,0] });
  assert.equal(result.bigBlindPayments, 10);
  assert.ok(result.smallBlindDirect);
  assert.deepEqual(result.stacks.map(row => row[0]).sort((a,b) => a-b), [20,25]);
  assert.deepEqual(result.bank, [0,0,1,0,0,0]);
});

test('a preliminary equal candidate must not eliminate mixtures that protect the bank', () => {
  const result = first(manual([100,200,400,500,1000], [3,8,3,3,1], 1200, 100, 400));
  assert.equal(result.bigBlindPayments, 3);
  assert.ok(result.reserve && result.bankReport.protectedRebuys > 0);
  const sb = first(manual([100,300,400,600,900], [4,6,5,1,0], 1800, 200, 300));
  assert.ok(sb.bigBlindPayments >= 2 && (sb.smallBlindDirect || sb.bankReport.sbExchanges));
});

test('packing past the first 64 combinations can make a blocked high chip changeable', () => {
  for (const [stock, sb, bb] of [[[5,6,3,3,1],2,3], [[12,2,4,1,3],1,2]]) {
    const result = first(manual([1,2,3,4,5], stock, 18, sb, bb));
    assert.ok(result.bigBlindPayments >= 3);
    for (const [i, n] of result.bank.entries()) {
      if (i + 1 > bb && n < stock[i]) assert.ok(result.bankReport.exchanges[i] > 0);
    }
  }
});

test('autonomy requires an actual BB even with a newly playable SB', () => {
  const input = manual([200,1200,1800,3000,4800], [6,0,4,2,0], 3600, 600, 1200);
  const choices = c.recommend(input);
  assert.equal(choices[0].result.bigBlindPayments, 0);
  assert.ok(!choices.some(option => option.label === 'Mayor autonomía'));
});

test('autonomy makes the cost of a direct SB visible when it consumes the last immediate exchange', () => {
  const [main, extra] = c.recommend(manual([200,1200,2000,2800,4600], [6,4,2,3,2], 5600, 1200, 2400));
  assert.equal(main.result.bankReport.sbImmediate, 1);
  assert.equal(extra.result.bankReport.sbImmediate, 0);
  assert.ok(extra.result.smallBlindDirect && extra.result.bigBlindPayments >= 1);
  assert.match(extra.reason, /canjes inmediatos.*1.*0/i);
});

test('an unavailable denomination cannot consume the budget for a 2.5 BB probe', () => {
  for (const last of [1000100, 1000000]) {
    const result = first(manual([200,400,600,800,last], [200,200,200,200,0], 161000, 10000, 32200));
    assert.equal(result.bigBlindPayments, 5);
    assert.ok(result.stacks.every(row => row[4] === 0));
  }
});

test('a smaller mixed deal cannot displace equally playable identical stacks at the cost of 41 protected rebuys', () => {
  const input = { ...c.DEFAULT_CONFIG, players: 8, equivalence: 'auto' };
  const mixed = first({ ...input, equivalence: 'manual', pointValue: 100 });
  const preferred = first(input);
  assert.ok(mixed.reserve && mixed.bigBlindPayments >= 5);
  assert.equal(preferred.config.pointValue, 1000);
  assert.equal(preferred.bankReport.protectedRebuys, 42);
  assert.ok(preferred.smallBlindDirect && preferred.bigBlindPayments >= 5);
  assert.equal(new Set(preferred.stacks.map(row => row.join())).size, 1);
});

test('ten seats at 500k have a tight 250-chip witness and a verified higher scale', () => {
  const input = { ...c.DEFAULT_CONFIG, players: 10, pointValue: 100, equivalence: 'manual' };
  const values = [100,500,2500,10000,50000,100000];
  const pieces = values.flatMap((v,i) => Array(input.inventory[i]).fill(v)).reverse();
  const largest = n => pieces.slice(0,n).reduce((a,b) => a+b, 0);
  assert.equal(largest(240), 4975000);
  assert.equal(largest(249), 4997500);
  assert.equal(largest(250), 5000000);
  const witness = Array.from({ length: 10 }, (_, i) => i < 5 ? [0,0,8,13,1,3] : [0,0,12,7,4,2]);
  for (const row of witness) {
    assert.equal(row.reduce((s,n,i) => s+n*values[i], 0), 500000);
    assert.equal(row.reduce((s,n) => s+n, 0), 25);
  }
  const expected = [100,150,0,0,0,0];
  assert.deepEqual(c.sessionBank({ config:input, stacks:witness, changes:[] }), expected);
  const low = first(input);
  assert.deepEqual(low.bank, expected);
  assert.ok(low.stacks.every(row => c.count(row) === 25));
  assert.equal(low.status, 'limited');
  assert.equal(low.bankReport.exchanges[5], 0);
  const high = first({ ...input, equivalence:'auto' });
  assert.equal(high.config.pointValue, 1000);
  assert.equal(high.status, 'verified');
  assert.equal(high.bankReport.protectedRebuys, 40);
});
