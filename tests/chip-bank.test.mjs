import assert from 'node:assert/strict';
import test from 'node:test';
import { bank as bankEngine, calculator } from './chip-test-helpers.mjs';

const { bankReport, bankLiquidity, bankChangeOptions } = bankEngine;

const values = [100, 200, 1000, 2000, 10000];
const casino = {...calculator.COLOR_CONFIG, players: 6, automatic: true, bb: 100, buyIn: 20000, chipValues: values, inventory: [80,80,80,80,80]};
const amount = (row, denominations = values) => row.reduce((sum, n, i) => sum + n * denominations[i], 0);
const take = (stock, chips) => stock.map((n, i) => n - chips[i]);

test('bank: returning the difference alone cannot certify a full BB exchange', () => {
  const input = {...casino, players: 2, inventory: [1,10,30,6,2]};
  const report = bankReport(input, [1,0,24,0,0]);
  assert.equal(report.sbExchanges, 0);
  assert.equal(report.exchanges[1], 0);
  assert.equal(report.exchanges[2], 0);
  assert.equal(report.reserve, false);
  assert.ok(report.warnings.length);
  assert.equal(report.exactRebuys, 1);
  assert.equal(report.protectedRebuys, 0);
});

test('bank: sufficient reserves and capital can fund a compact rebuy from the actual bank', () => {
  const bank = [80,50,62,62,74];
  const report = bankReport(casino, bank);
  assert.ok(report.reserve);
  assert.deepEqual(report.exchanges, [0,2,5,2,5]);
  assert.equal(report.sbExchanges, 40);
  assert.deepEqual(report.rebuy, [0,0,0,0,2]);
  assert.equal(report.exactRebuys, 47);
  assert.ok(report.protectedRebuys >= 37);
  assert.deepEqual(report.afterRebuy.exchanges, [0,2,5,2,5]);
  assert.ok(report.afterRebuy.reserve);
  assert.ok(bankLiquidity(casino, bank).every(n => n === 0));
  assert.deepEqual(bank, [80,50,62,62,74]);
});

test('bank: numbered chips use actual monetary values, composed BB payments and physical rebuy inventory', () => {
  const input = {players: 6, pointValue: 100, inventory: [100,150,100,100,25,25], buyIn: 20000, automatic: true, bb: 100};
  const report = bankReport(input, [40,132,82,94,25,25]);
  assert.equal(report.sbExchanges, 20);
  assert.equal(report.exchanges[2], 5);
  assert.equal(report.exchanges[3], 4);
  assert.ok(report.reserve);
  assert.deepEqual(report.rebuy, [0,0,0,2,0,0]);
  const short = bankReport(input, [1,0,0,0,25,25]);
  assert.equal(short.exactRebuys, 0);
  assert.equal(short.rebuy, null);
  assert.equal(short.afterRebuy, null);
  assert.equal(short.reserve, false);
});

test('bank: an exact interchange that preserves both whites wins over a shorter one', () => {
  const input = {...casino, inventory: [2,35,1,54,6], chipValues: [100,200,500,1000,10000]};
  const bank = [2,5,1,0,0];
  const options = bankChangeOptions(input, bank, 3);
  assert.deepEqual(options[0], [0,5,0,0,0]);
  assert.ok(options.some(row => row.join() === '1,2,1,0,0'));
  const after = take(bank, options[0]);
  after[3]++;
  assert.equal(bankReport(input, after).sbExchanges, 1);
});

test('bank: without the intermediate denomination, changing a blue costs ten reds', () => {
  const input = {...casino, inventory: [80,80,0,80,80]};
  const report = bankReport(input, [80,20,0,56,74]);
  assert.equal(report.exchanges[3], 10);
  assert.ok(report.warnings.some(w => /2.000.*10 fichas/.test(w)));
});

test('bank: exchange by value across physical color order and over a thousand total chips', () => {
  const input = {...casino, chipValues: [200,100,1000,2000,10000]};
  assert.deepEqual(bankChangeOptions(input, [0,2,0,0,0], 0), [[0,2,0,0,0]]);
  const many = {...casino, inventory: [1,0,0,1000,2], chipValues: [1,2,3,4,4001], automatic: false, small: 1, big: 2, buyIn: 4001};
  assert.deepEqual(bankChangeOptions(many, [1,0,0,1000,0], 4), [[1,0,0,1000,0]]);
});

test('bank: distinct SB and BB difference require disjoint exact payments', () => {
  const cfg = {...casino, automatic: false, small: 100, big: 300, chipValues: [100,200,300,1000,3000]};
  assert.equal(bankReport(cfg, [1,1,0,0,0]).sbExchanges, 1);
  assert.equal(bankReport(cfg, [0,10,0,0,0]).sbExchanges, 0);
  assert.equal(bankReport(cfg, [2,0,0,0,0]).sbExchanges, 0);
  assert.equal(bankReport(cfg, [3,0,0,0,0]).sbExchanges, 1);
});

test('bank: a bounded search never reports a rebuy count without a deliverable witness', () => {
  const chipValues = [11,13,15,21,25];
  const input = {...casino, chipValues, automatic: false, small: 11, big: 13, inventory: Array(5).fill(1000), buyIn: 18615};
  const bank = Array(5).fill(980);
  const result = bankReport(input, bank);
  assert.ok(result.exactRebuys >= 1);
  assert.ok(result.rebuy && result.afterRebuy);
  assert.equal(amount(result.rebuy, chipValues), input.buyIn);
  assert.ok(take(bank, result.rebuy).every(n => n >= 0));
});

test('bank: an impossible odd exchange leaves the search budget available for exact rebuys', () => {
  const chipValues = [2,4,6,8,9001];
  const input = {...casino, chipValues, automatic: false, small: 2, big: 4, inventory: Array(5).fill(1000), buyIn: 9005};
  const result = bankReport(input, [1000,994,1000,1000,994]);
  assert.equal(result.exchanges[4], 0);
  assert.equal(result.exactRebuys, 994);
  assert.deepEqual(result.rebuy, [0,1,0,0,1]);
  assert.equal(result.limited, false);
});

function replayOrders(input, onComplete) {
  const initial = take(input.inventory, [0,30,18,18,6]);
  const reports = new Map();
  const options = new Map();
  const session = { config: input, stacks: Array(6).fill([0,5,3,3,1]), changes: [] };
  let completed = 0;
  function check(bank, remaining) {
    assert.deepEqual(calculator.sessionBank(session), bank);
    assert.equal(amount(bank), amount(initial));
    const key = bank.join();
    if (!reports.has(key)) reports.set(key, bankReport(input, bank));
    const report = reports.get(key);
    assert.equal(report.sbExchanges, bank[0] / 2);
    if (!remaining.length) {
      onComplete?.(bank, report);
      completed++;
      return;
    }
    // A 5-BB payout uses available reds first, then pairs of whites.
    const reds = Math.min(bank[1], 5);
    const steps = [
      [1, [2,0,0,0,0]],
      [2, [10-2*reds,reds,0,0,0]],
      [3, [10-2*reds,reds,1,0,0]],
      [3, [0,0,2,0,0]],
      [4, [0,0,0,5,0]]
    ];
    for (const k of new Set(remaining)) {
      const [received, given] = steps[k];
      if (given.some((n,i) => n > bank[i])) continue;
      assert.ok(report.exchanges[received] > 0);
      assert.equal(amount(given), values[received]);
      const optionKey = key + ':' + received;
      if (!options.has(optionKey)) options.set(optionKey, bankChangeOptions(input, bank, received));
      assert.ok(options.get(optionKey).some(row => row.join() === given.join()));
      const after = take(bank, given);
      after[received]++;
      assert.ok(after.every((n,i) => n >= 0 && n <= input.inventory[i]));
      session.changes.push({ denomination: received, given });
      const rest = [...remaining];
      rest.splice(rest.indexOf(k), 1);
      check(after, rest);
      session.changes.pop();
    }
  }
  check(initial, [0,0,0,1,2,3,4]);
  return completed;
}

test('bank: all 840 orders preserve money, yet the subsequent full stack consumes the last SB reserve', () => {
  const input = {...casino, inventory: [6,45,24,26,7]};
  assert.equal(bankReport(input, [6,15,6,8,1]).reserve, true);
  const completed = replayOrders(input, (bank,report) => {
    assert.equal(report.exactRebuys, 1);
    assert.equal(report.protectedRebuys, 0);
    assert.equal(report.afterRebuy.reserve, false);
    const post = take(bank, [0,5,3,3,1]);
    assert.deepEqual(post, [0,3,1,2,1]);
    assert.equal(amount(post), 15600);
  });
  assert.equal(completed, 840);
  const end = bankReport(input, [0,3,1,2,1]);
  assert.equal(end.sbExchanges, 0);
  assert.equal(end.reserve, false);
  assert.equal(end.exactRebuys, 0);
  assert.ok(end.warnings.some(w => /circulaci/.test(w)));
});

test('bank: one more red or two whites cover all 840 orders under the same adaptive exchange policy', () => {
  assert.equal(replayOrders({...casino, inventory: [12,36,24,24,8]}), 756);
  assert.equal(replayOrders({...casino, inventory: [12,37,24,24,8]}), 840);
  assert.equal(replayOrders({...casino, inventory: [14,36,24,24,8]}), 840);
});
