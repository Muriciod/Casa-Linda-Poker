import test from 'node:test';
import assert from 'node:assert/strict';
import { calculator as c, tables } from './chip-test-helpers.mjs';

// Hand-checked scenarios. Cabinet 1 always uses the printed points and the real 500-chip stock.
const numbered = { ...c.DEFAULT_CONFIG, inventory: [100, 150, 100, 100, 25, 25], equivalence: 'auto' };
const colors = { ...c.COLOR_CONFIG, inventory: [80, 80, 80, 80, 80], autoValues: true };
const manualColors = { ...colors, autoValues: false, chipValues: [100, 200, 1000, 2000, 10000] };
const printed = [1, 5, 25, 100, 500, 1000];
const total = (values, row) => row.reduce((sum, quantity, i) => sum + quantity * values[i], 0);

// Subset sums from individual physical chips. Independent of the engine's payment counter.
function paymentCosts(values, row, limit) {
  const costs = new Map([[0, 0]]);
  for (const [i, value] of values.entries()) {
    for (let chip = 0; chip < row[i] && value <= limit; chip++) {
      for (const [amount, cost] of [...costs]) {
        const next = amount + value;
        if (next <= limit && cost + 1 < (costs.get(next) ?? Infinity)) costs.set(next, cost + 1);
      }
    }
  }
  return costs;
}

function verify(input, options) {
  const label = JSON.stringify(input);
  assert.ok(options.length >= 1 && options.length <= 3, label);
  const distinct = new Set();
  for (const { result } of options) {
    const { config, stacks, bank, status, bankReport } = result;
    assert.equal(config.buyIn, input.buyIn, label);
    assert.equal(config.players, input.players, label);
    assert.deepEqual(config.inventory, input.inventory, label);
    assert.deepEqual(c.blinds(config), { small: input.small, big: input.big }, label);
    let values;
    if (input.caseId === 2) {
      values = config.chipValues;
      assert.equal(values.length, 5, label);
      assert.equal(new Set(values).size, 5, label);
      assert.ok(values.every(v => Number.isSafeInteger(v) && v > 0), label);
      if (!input.autoValues) assert.deepEqual(values, input.chipValues, label);
    } else {
      assert.ok([100, 1000].includes(config.pointValue), label);
      if (input.equivalence === 'manual') assert.equal(config.pointValue, input.pointValue, label);
      values = printed.map(v => v * config.pointValue);
    }
    distinct.add(JSON.stringify([values, stacks]));
    assert.equal(stacks.length, input.players, label);
    for (const row of [...stacks, bank]) {
      assert.equal(row.length, values.length, label);
      assert.ok(row.every(n => Number.isSafeInteger(n) && n >= 0), label);
    }
    for (const row of stacks) assert.equal(total(values, row), input.buyIn, label);
    assert.deepEqual(bank.map((n, i) => n + stacks.reduce((sum, row) => sum + row[i], 0)), input.inventory, label);
    assert.equal(total(values, bank) + input.players * input.buyIn, total(values, input.inventory), label);
    const session = { config, stacks, changes: [] };
    c.validateNewSession(session);
    assert.deepEqual(c.sessionBank(session), bank, label);
    assert.ok(['verified', 'limited', 'provisional'].includes(status), label);
    if (status === 'provisional') assert.equal(result.optimal, false, label);
    assert.ok(Number.isInteger(bankReport.protectedRebuys) && Number.isInteger(bankReport.exactRebuys), label);
    assert.ok(bankReport.protectedRebuys >= 0 && bankReport.protectedRebuys <= bankReport.exactRebuys, label);
    assert.ok(bankReport.exactRebuys * input.buyIn <= total(values, bank), label);
    if (bankReport.exactRebuys > 0) {
      assert.equal(total(values, bankReport.rebuy), input.buyIn, label);
      assert.ok(bankReport.rebuy.every((n, i) => Number.isInteger(n) && n >= 0 && n <= bank[i]), label);
      assert.ok(bankReport.afterRebuy, label);
    }
  }
  assert.equal(distinct.size, options.length, label);
  return options[0].result;
}

function matrix(t, base, check) {
  const elapsed = [];
  for (const [buyIn, small, big] of tables) {
    for (let players = 2; players <= 10; players++) {
      const input = structuredClone({ ...base, buyIn, players, small, big, bb: buyIn / big });
      const original = structuredClone(input);
      const start = performance.now();
      if (base === numbered && small === 250) {
        assert.throws(() => c.recommend(input), { code: 'impossible', message: /250.*300.*600/ });
        elapsed.push(performance.now() - start);
        assert.deepEqual(input, original);
        const suggested = { ...input, automatic: false, small: 300, big: 600 };
        verify(suggested, c.recommend(suggested));
        continue;
      }
      const options = c.recommend(input);
      elapsed.push(performance.now() - start);
      assert.deepEqual(input, original);
      check(input, verify(input, options), options);
    }
  }
  assert.equal(elapsed.length, 90);
  elapsed.sort((a, b) => a - b);
  t.diagnostic(`90 calls · p50 ${elapsed[44].toFixed(1)} ms · p95 ${elapsed[85].toFixed(1)} ms · max ${elapsed.at(-1).toFixed(1)} ms`);
}

// For this chain of divisors, every denomination above the smallest
// requires at least (BB mod denomination) in lower chips per payment.
function numberedPayments(row, big, pointValue) {
  const target = big / pointValue;
  let cash = 0, payments = Infinity;
  for (const [i, value] of printed.entries()) {
    const remainder = target % value;
    if (remainder) payments = Math.min(payments, Math.floor(cash / remainder));
    cash += row[i] * value;
  }
  return Math.min(payments, Math.floor(cash / target));
}

test('numbered case · 90 tables use compatible scales, playable BBs and a verified fallback for SB 250', t => {
  matrix(t, numbered, (input, result) => {
    const values = printed.map(v => v * result.config.pointValue);
    const capacity = result.stacks.map(row => numberedPayments(row, input.big, result.config.pointValue));
    assert.equal(result.bigBlindPayments, Math.min(...capacity), JSON.stringify(input));
    assert.ok(result.bigBlindPayments >= 1);
    for (const row of result.stacks) {
      const reachable = paymentCosts(values, row, input.big);
      assert.ok(reachable.has(input.big), JSON.stringify(input));
      assert.ok(reachable.has(input.small) || result.bankReport.sbExchanges > 0, JSON.stringify(input));
    }
    if (input.big === 200 && input.players <= 8) {
      // Five 200 payments require ten 100s. At nine or ten seats this consumes
      // at least 90 of the 100 whites, so full reserve may take priority.
      assert.ok(result.stacks.every(row => row[0] >= 10));
      assert.ok(result.bigBlindPayments >= 5);
    }
  });
});

test('automatic colors · 90 tables including A–D keep the base and cover every half-BB with autonomy', t => {
  matrix(t, colors, (input, result, options) => {
    const { small, big, bb } = input;
    const values = [small, big, 5 * big, 10 * big, 50 * big];
    const capital = bb === 100 ? 1 : 0;
    assert.deepEqual(result.config.chipValues, values);
    assert.deepEqual(result.stacks, Array(input.players).fill([0, 5, 3, 3, capital]));
    assert.equal(result.bigBlindPayments, 5);
    assert.ok(result.bankReport.reserve);
    const second = options.find(option => option.label === 'Mayor autonomía')?.result;
    assert.ok(second, JSON.stringify(input));
    assert.deepEqual(second.config.chipValues, values);
    assert.deepEqual(second.stacks, Array(input.players).fill([2, 4, 3, 3, capital]));
    assert.equal(second.bigBlindPayments, 5);
    assert.ok(second.bankReport.reserve);
    const reachable = paymentCosts(values, second.stacks[0], input.buyIn);
    for (let amount = small; amount <= input.buyIn; amount += small) assert.ok(reachable.has(amount));
  });
});

test('numbered case · manual scales preserve printed values and reject incompatible stock and blinds', () => {
  for (const [buyIn, small, big] of tables) {
    for (const pointValue of [100, 1000]) {
      const input = { ...numbered, buyIn, small, big, bb: buyIn / big, players: 6, equivalence: 'manual', pointValue };
      if (small % pointValue !== 0) assert.throws(() => c.recommend(input), /ciegas|compatible|equivalencia/i);
      else if (pointValue === 100 && buyIn === 1000000) assert.throws(() => c.recommend(input), /inventario|insuficiente/i);
      else verify(input, c.recommend(input));
    }
  }
});

test('numbered case · autonomy makes the SB and 2.5 BB payable without losing the initial five BBs', () => {
  const input = { ...numbered, players: 6, buyIn: 500000, small: 5000, big: 10000, bb: 50 };
  const options = c.recommend(input);
  const main = verify(input, options);
  assert.equal(main.smallBlindDirect, false);
  const second = options.find(option => option.label === 'Mayor autonomía')?.result;
  assert.ok(second);
  assert.equal(second.config.pointValue, main.config.pointValue);
  assert.ok(second.bankReport.reserve);
  for (const row of second.stacks) {
    const values = printed.map(v => v * second.config.pointValue);
    const amounts = paymentCosts(values, row, 25000);
    assert.ok(amounts.has(5000) && amounts.has(25000));
    assert.ok(numberedPayments(row, input.big, second.config.pointValue) >= 5);
  }
});

test('numbered case · scarce small chips, missing intermediate values and mandatory mixed stacks', () => {
  const fixed = { ...numbered, automatic: false, pointValue: 100, equivalence: 'manual', small: 100 };
  const mixed = { ...fixed, big: 500, buyIn: 1000, players: 2, inventory: [5, 3, 0, 0, 0, 0] };
  const result = verify(mixed, c.recommend(mixed));
  assert.notDeepEqual(result.stacks[0], result.stacks[1]);
  assert.deepEqual(result.bank, [0, 0, 0, 0, 0, 0]);
  assert.equal(result.bankReport.exactRebuys, 0);
  assert.equal(result.bankReport.reserve, false);
  const paired = { ...fixed, big: 200, buyIn: 6000, players: 3, inventory: [40, 0, 8, 0, 0, 0] };
  assert.ok(verify(paired, c.recommend(paired)).bigBlindPayments >= 5);
  // The 2,500 chips provide ample nominal value but cannot make a 1,000 stack.
  const impossible = { ...mixed, inventory: [2, 1, 20, 0, 0, 0] };
  assert.throws(() => c.recommend(impossible), { code: 'impossible', message: /utilizable/i });
});

test('a tight manual scale still spreads the available betting chips across all ten seats', () => {
  const input = { ...numbered, buyIn: 500000, small: 5000, big: 10000, bb: 50,
    players: 10, pointValue: 100, equivalence: 'manual' };
  const result = verify(input, c.recommend(input));
  assert.ok(result.stacks.every(row => numberedPayments(row, input.big, 100) >= 5));
  assert.ok(result.stacks.every(row => c.count(row) <= 30));
  // Only 85,000 Gs. can remain, so a complete 100,000 exchange is impossible.
  assert.equal(result.bankReport.reserve, false);
  assert.equal(result.bankReport.exchanges[5], 0);
});

test('automatic colors · 117 inventory profiles respect physical stock and preserve known solutions', t => {
  // The final column is the largest table with a known feasible allocation.
  const profiles = [
    [[80, 80, 80, 80, 80], 10], [[12, 36, 24, 24, 8], 10], [[4, 30, 18, 18, 6], 10],
    [[8, 60, 12, 45, 4], 10], [[80, 80, 0, 80, 80], 10], [[2, 80, 80, 80, 80], 10],
    [[80, 12, 80, 80, 80], 10], [[80, 80, 6, 80, 80], 10], [[80, 80, 80, 80, 3], 10],
    [[80, 80, 80, 80, 0], 10], [[0, 80, 80, 80, 80], 10], [[80, 0, 80, 80, 80], 10],
    [[2, 2, 2, 2, 2], 2],
  ];
  let solved = 0, diagnosed = 0;
  for (const [stock, knownFeasible] of profiles) {
    for (let players = 2; players <= 10; players++) {
      const input = { ...colors, automatic: false, buyIn: 20000, small: 100, big: 200, bb: 100, players, inventory: [...stock] };
      let options;
      try {
        options = c.recommend(input);
      } catch (error) {
        assert.ok(players > knownFeasible, JSON.stringify({ stock, players, error: error.message }));
        assert.ok(['families', 'inconclusive'].includes(error.code), error.message);
        assert.match(error.message, /inventario|automátic|búsqueda|denominaciones|existencias/i);
        diagnosed++;
        continue;
      }
      assert.deepEqual(input.inventory, stock);
      const main = verify(input, options);
      assert.ok(main.bigBlindPayments >= 1, JSON.stringify({ stock, players }));
      // If the red/green stock can fund a small opening and the two
      // remaining colors can carry the capital, avoid all-capital stacks.
      if (stock[1] >= players && stock[2] >= players && stock[3] + 2 * stock[4] >= 2 * players) {
        assert.ok(main.bigBlindPayments >= Math.min(3, Math.floor(stock[1] / players)),
          JSON.stringify({ stock, players, values: main.config.chipValues }));
      }
      solved++;
    }
  }
  assert.equal(solved + diagnosed, 117);
  t.diagnostic(`${solved} exact tables, ${diagnosed} diagnostics`);
});

test('manual colors · mixed allocations, manual blind ratio and incompatible buy-in residues', () => {
  const input = { ...manualColors, automatic: false, buyIn: 20000, small: 100, big: 200, bb: 100, players: 6 };
  const mixed = { ...input, inventory: [12, 36, 24, 24, 8], players: 8 };
  assert.ok(new Set(verify(mixed, c.recommend(mixed)).stacks.map(row => row.join())).size > 1);
  for (const extra of [{ big: 300 }, { buyIn: 17300 }, { inventory: [80, 80, 80, 0, 80] }, { inventory: [80, 80, 0, 80, 80] }]) {
    const custom = { ...input, ...extra };
    verify(custom, c.recommend(custom));
  }
  assert.throws(() => c.recommend({ ...input, buyIn: 17350 }), { code: 'impossible', message: /50 Gs.*17[.]?300/ });
});

test('automatic colors · a scarce red can be explicitly reassigned and a higher-value white exchanged', () => {
  const input = { ...colors, buyIn: 20000, small: 100, big: 200, bb: 100, players: 6, inventory: [80, 12, 80, 80, 80] };
  const options = c.recommend(input);
  const main = verify(input, options);
  assert.ok(!main.reassigned);
  const offer = options.find(option => option.result.reassigned);
  assert.ok(offer);
  assert.match(offer.label, /reasignaci/i);
  const { config, stacks, bank } = offer.result;
  assert.deepEqual(config.chipValues, [200, 100, 1000, 2000, 10000]);
  const change = { denomination: 0, given: [0, 2, 0, 0, 0] };
  assert.deepEqual(c.changeOptions(bank, 0, config), [change.given]);
  const after = c.sessionBank({ config, stacks, changes: [change] });
  assert.deepEqual(after, [bank[0] + 1, bank[1] - 2, ...bank.slice(2)]);
  assert.equal(total(config.chipValues, after), total(config.chipValues, bank));
});

test('both cases · exhausted search distinguishes no witness from a provisional exact allocation', () => {
  const cases = [
    [c.createEngine(printed), { ...numbered, pointValue: 100, equivalence: 'manual' }],
    [c.createEngine([1, 2, 10, 20, 100], 100), { ...manualColors, buyIn: 20000, small: 100, big: 200, bb: 100 }],
  ];
  for (const [engine, input] of cases) {
    assert.throws(() => engine.search(input, { left: 0, perFamily: 100 }), { code: 'inconclusive' });
    const { chosen } = engine.search(input, { left: 100, perFamily: 100 });
    assert.equal(chosen.status, 'provisional');
    assert.ok(chosen.warnings.some(message => /límite/i.test(message)));
    verify(input, [{ result: chosen }]);
  }
});

test('both cases · reject new sessions with inverted blinds and still reconstruct historical movements', () => {
  for (const base of [numbered, manualColors]) {
    const input = { ...base, buyIn: 20000, bb: 100, automatic: false, small: 100, big: 200 };
    const { config, stacks, bank } = c.recommend(input)[0].result;
    const given = base === numbered ? [5, 0, 0, 0, 0, 0] : [2, 0, 0, 0, 0];
    const historical = { config: { ...config, small: 900 }, stacks, changes: [{ denomination: 1, given }] };
    assert.throws(() => c.validateNewSession(historical), { code: 'invalid' });
    assert.deepEqual(c.sessionBank(historical), [bank[0] - given[0], bank[1] + 1, ...bank.slice(2)]);
  }
});

test('deterministic output for both cases, including decimal-ladder gaps and stock pressure', () => {
  for (const base of [numbered, colors, manualColors]) {
    const [small, big, buyIn] = base === colors ? [125, 250, 12500] : [100, 200, 20000];
    const input = { ...base, small, big, buyIn, bb: buyIn / big, players: 7, automatic: false };
    if (base === manualColors) input.inventory = [12, 36, 24, 24, 8];
    const original = structuredClone(input);
    const first = c.recommend(input);
    verify(input, first);
    assert.deepEqual(c.recommend(original), first);
    assert.deepEqual(input, original);
  }
});

test('both cases · deeper manual stacks fund extra capital without inflating betting piles', () => {
  for (const base of [numbered, colors]) {
    let opening;
    for (const depth of [25, 37.5, 50, 75, 100, 150, 200, 350]) {
      const input = { ...base, buyIn: depth * 200, bb: 100, small: 100, big: 200, automatic: false, players: 6 };
      const result = verify(input, c.recommend(input));
      assert.ok(result.bigBlindPayments >= 5);
      if (depth % 50 !== 0) continue;
      const values = base === numbered ? printed.map(v => v * result.config.pointValue) : result.config.chipValues;
      const betting = result.stacks.map(row => row.filter((_, i) => values[i] < 10000));
      if (depth === 50) opening = { values, betting };
      else assert.deepEqual({ values, betting }, opening, JSON.stringify(input));
    }
  }
});

// Exhaustive physical assignment: each chip stays in the bank or goes to one seat.
// Keeping only per-seat totals is lossless once a chip has been processed.
function feasible(values, inventory, target, players) {
  const start = Array(players).fill(0);
  const states = new Map([[start.join(), start]]);
  const goal = Array(players).fill(target).join();
  for (const [i, value] of values.entries()) {
    for (let chip = 0; chip < inventory[i]; chip++) {
      for (const totals of [...states.values()]) {
        for (let seat = 0; seat < players; seat++) {
          if (totals[seat] + value > target) continue;
          const next = totals.slice();
          next[seat] += value;
          const key = next.join();
          if (key === goal) return true;
          states.set(key, next);
        }
      }
    }
  }
  return false;
}

for (const [name, base] of [['numbered', numbered], ['personalized', manualColors]]) {
  test(`${name} · seeded small tables agree with exhaustive physical assignment`, () => {
    let seed = 0xC451A;
    function draw(max) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor(seed * max / 2 ** 32);
    }
    let possible = 0;
    for (let trial = 0; trial < 50; trial++) {
      const players = 2 + draw(2);
      const values = base === numbered ? printed.map(n => 100 * n) : [1, 2 + draw(2), 4 + draw(3), 7 + draw(3), 10 + draw(4)];
      const inventory = values.map(() => draw(4));
      inventory[0] = players + draw(6);
      const buyIn = (3 + draw(10)) * values[0];
      const input = { ...base, players, inventory, buyIn, automatic: false, small: values[0], big: values[0] };
      if (base === numbered) Object.assign(input, { equivalence: 'manual', pointValue: 100 });
      else input.chipValues = values;
      if (feasible(values, inventory, buyIn, players)) {
        const result = verify(input, c.recommend(input));
        for (const [i, value] of values.entries()) {
          const lower = result.bank.map((n, j) => values[j] < value ? n : 0);
          const expected = paymentCosts(values, lower, value).get(value) ?? 0;
          assert.equal(result.bankReport.exchanges[i], expected, JSON.stringify(input));
        }
        possible++;
      } else {
        assert.throws(() => c.recommend(input), { code: 'impossible' });
      }
    }
    assert.ok(possible > 0 && possible < 50);
  });
}
