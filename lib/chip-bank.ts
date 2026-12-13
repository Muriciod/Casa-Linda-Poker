import { blinds, chipValues, compare, count, gcd, type Config } from './chip-values';

export type BlindChange = { received: number[]; given: number[]; pot: number[] };
type Split = Pick<BlindChange, 'given' | 'pot'>;
type Capacity = {
  sbExchanges: number;
  exchanges: number[];
  reserve: boolean;
};
type Coverage = Capacity & {
  bbInCirculation: number;
  sbImmediate: number;
  sbChange: BlindChange | null;
};

export type BankReport = Coverage & {
  exactRebuys: number;
  exactRebuy: number[] | null;
  exactAfterSuggested: number;
  protectedRebuys: number;
  rebuy: number[] | null;
  afterRebuy: Coverage | null;
  warnings: string[];
  limited: boolean;
};

const take = (bank: number[], row: number[], copies = 1) => bank.map((n, i) => n - copies * row[i]);
const copiesOf = (bank: number[], row: number[]) =>
  row.reduce((copies, n, i) => n ? Math.min(copies, Math.floor(bank[i] / n)) : copies, Infinity);

// Indices always identify physical colors. Only the search order depends on value.
function cashier(config: Config, budget: number) {
  const values = chipValues(config);
  const order = values.map((_, i) => i).sort((a, b) => values[b] - values[a]);
  const chain = order.every((i, k) => !k || values[order[k - 1]] % values[i] === 0);
  const { big, small } = blinds(config);
  const goal = small < big ? Math.ceil(config.players / 2) : 0;

  // The first feasible descending payment is minimal on a divisibility chain.
  // Otherwise prove the minimum by bounding the number of remaining chips.
  function payments(bank: number[], target: number, below = Infinity, limit = 1,
                    accept?: (row: number[]) => boolean) {
    const rows: number[][] = [];
    if (!Number.isSafeInteger(target) || target <= 0) return rows;
    const row = values.map(() => 0);
    const capacity = new Array<number>(order.length + 1);
    const divisor = new Array<number>(order.length + 1);
    capacity[order.length] = 0;
    divisor[order.length] = 0;
    for (let k = order.length - 1; k >= 0; k--) {
      const i = order[k];
      const usable = values[i] < below && values[i] <= target && bank[i] > 0;
      capacity[k] = capacity[k + 1] + (usable ? values[i] * bank[i] : 0);
      divisor[k] = usable ? gcd(values[i], divisor[k + 1]) : divisor[k + 1];
    }
    let best = Infinity;
    function search(k: number, left: number, used: number) {
      if (--budget < 0 || left > capacity[k] || (left && left % divisor[k])) return;
      if (left === 0) {
        if (accept && !accept(row)) return;
        if (limit === 1) {
          if (used < best) rows[0] = [...row];
          best = Math.min(best, used);
        } else rows.push([...row]);
        return;
      }
      const i = order[k], value = values[i];
      if (used + Math.ceil(left / value) >= best) return;
      const minimum = Math.max(0, Math.ceil((left - capacity[k + 1]) / value));
      const maximum = value < below ? Math.min(bank[i], Math.floor(left / value)) : 0;
      for (let n = maximum; n >= minimum; n--) {
        const rest = left - n * value;
        // Replacing another chip by smaller ones cannot lower this bound.
        if (rest && best < Infinity && used + n + Math.ceil(rest / values[order[k + 1]]) >= best) break;
        row[i] = n;
        search(k + 1, rest, used + n);
        if (budget < 0 || (rows.length === limit && (limit > 1 || chain || accept))) break;
      }
      row[i] = 0;
    }
    search(0, target, 0);
    return rows;
  }

  // A full exchange must fund both pot and difference with disjoint chips.
  function split(bank: number[], amount: number, pot: number): Split | undefined {
    if (pot <= 0 || pot >= amount) return;
    const first = Math.min(pot, amount - pot);
    const second = amount - first;
    let result: Split | undefined;
    function complete(row: number[]) {
      const other = payments(take(bank, row), second)[0];
      if (!other) return false;
      result = { given: row.map((n, i) => n + other[i]), pot: first === pot ? [...row] : other };
      return true;
    }
    // Reserve the smaller payment first. If it strands the difference, try
    // every other composition until a witness is found or the budget expires.
    const start = payments(bank, first)[0];
    if (start && !complete(start) && !chain) payments(bank, first, Infinity, 1, complete);
    return result;
  }

  function exchangeBlinds(bank: number[], limit: number) {
    let remaining = bank, paid = 0;
    let first: Split | undefined;
    while (goal && paid < limit && budget >= 0) {
      const payment = split(remaining, big, small);
      if (!payment) break;
      first ??= payment;
      const copies = Math.min(limit - paid, copiesOf(remaining, payment.given));
      remaining = take(remaining, payment.given, copies);
      paid += copies;
    }
    return { paid, remaining, first };
  }

  function circulation(bank: number[], i: number) {
    return config.inventory[i] - bank[i];
  }

  // A player who can already separate the SB from the tender needs no
  // exchange. An interrupted subset check cannot certify a useful receipt.
  function needsSplit(received: number[]) {
    return !payments(received, small, Infinity, 1, () => true).length && budget >= 0;
  }

  // Pair disjoint BB receipts with the disjoint deliveries already proved
  // by exchangeBlinds. New chips from either side never fund the sequence.
  function executable(bank: number[], capacity: Capacity & { first?: Split }): Coverage {
    const { first, ...status } = capacity;
    const bbIndex = values.indexOf(big);
    const bbInCirculation = bbIndex < 0 ? 0 : circulation(bank, bbIndex);
    let sbImmediate = 0, sbChange: BlindChange | null = null;
    if (first) {
      let remaining = values.map((v,i) => v === small ? 0 : circulation(bank, i));
      while (sbImmediate < status.sbExchanges && budget >= 0) {
        const received = payments(remaining, big, Infinity, 1, needsSplit)[0];
        if (!received) break;
        sbChange ??= { received, ...first };
        const copies = Math.min(status.sbExchanges - sbImmediate, copiesOf(remaining, received));
        sbImmediate += copies;
        remaining = take(remaining, received, copies);
      }
    }
    return { ...status, bbInCirculation, sbImmediate, sbChange };
  }

  // Construct one simultaneous reserve from the bank alone. Received chips
  // never fund later requests in this conservative short-term profile.
  function reservePool(bank: number[]) {
    const { paid, remaining } = exchangeBlinds(bank, goal);
    if (paid < goal) return null;
    let pool = remaining;
    const large = order.filter(i => circulation(bank, i) >= 2 && values[i] >= 5 * big && values[i] <= 20 * big)
      .sort((a, b) => Math.abs(values[a] - 10 * big) - Math.abs(values[b] - 10 * big))[0];
    for (const i of order) {
      const value = values[i];
      if (value <= big || circulation(bank, i) <= 0) continue;
      const change = payments(pool, value, value)[0];
      if (!change) return null;
      pool = take(pool, change);
      if (i === large) {
        const call = split(pool, value, big);
        if (!call) return null;
        pool = take(pool, call.given);
      }
    }
    return pool;
  }

  function coverage(bank: number[], limit = Infinity) {
    const { paid: sbExchanges, first } = exchangeBlinds(bank, limit);
    const exchanges = values.map(value => {
      const row = payments(bank, value, value)[0];
      return row ? count(row) : 0;
    });
    const reserve = sbExchanges >= goal && reservePool(bank) !== null;
    return { sbExchanges, exchanges, reserve, first };
  }

  function inspect(bank: number[]) {
    const status = executable(bank, coverage(bank));
    return { status, limited: budget < 0 };
  }

  function deficits(bank: number[], current: Capacity) {
    let impossible = 0, difficult = 0;
    for (const i of order) {
      if (values[i] <= big || circulation(bank, i) <= 0) continue;
      if (!current.exchanges[i]) impossible++;
      else if (current.exchanges[i] > 5) difficult++;
    }
    return [
      Number(goal > 0 && !current.sbExchanges), impossible,
      Math.max(0, goal - current.sbExchanges), Number(!current.reserve), difficult
    ];
  }

  function liquidity(bank: number[], onLimit?: () => void) {
    const status = coverage(bank, goal);
    const exact = payments(bank, config.buyIn)[0];
    const protectedPool = status.reserve && exact && reservePool(bank);
    const protectedRow = protectedPool && payments(protectedPool, config.buyIn)[0];
    const protectedRebuy = protectedRow && reservePool(take(bank, protectedRow));
    if (budget < 0) onLimit?.();
    return [...deficits(bank, status), Number(!exact), Number(!protectedRebuy)];
  }

  // Rebuy witnesses withdraw capital. Count only complete, repeatable payments.
  // The protected path also recomputes the reserve for newly circulating chips.
  function rebuys(bank: number[], protect: boolean) {
    let paid = 0, remaining = bank;
    let first: number[] | undefined;
    while (budget >= 0) {
      const spendable = protect ? reservePool(remaining) : remaining;
      if (!spendable) break;
      const row = payments(spendable, config.buyIn)[0];
      if (!row) break;
      const copies = copiesOf(spendable, row);
      const after = take(remaining, row, copies);
      if (protect) {
        // The reserve profile changes at one and two circulating chips.
        // From copy two onward the requests are identical, and every
        // intermediate bank contains the full reserve proved at the end.
        if (copies > 1 && !reservePool(take(remaining, row))) break;
        if (!reservePool(after)) {
          if (copies > 1) { first ??= row; paid++; }
          break;
        }
      }
      first ??= row;
      paid += copies;
      remaining = after;
    }
    return { paid, first };
  }

  function report(bank: number[]): BankReport {
    const current = inspect(bank).status;
    const warnings: string[] = [];
    if (current.sbExchanges < goal) {
      const recover = exchangeBlinds(config.inventory, goal).paid > current.sbExchanges;
      warnings.push(`Entregas de SB y vuelto verificadas con el banco: ${current.sbExchanges}.` +
        (recover ? ' Otras entregas pueden requerir fichas en circulación.' : ''));
    }
    const missing = values.filter((v, i) => v > big && circulation(bank, i) > 0 && !current.exchanges[i]);
    if (missing.length) {
      const recover = missing.some(value => payments(config.inventory, value, value).length);
      warnings.push(`Sin canje verificado ahora para ${missing.map(v => v.toLocaleString('es-PY')).join(', ')} Gs.` +
        (recover ? ' Parte del cambio depende de recuperar fichas en circulación.' : ''));
    }
    if (!current.reserve && !warnings.length) warnings.push('Los cambios individuales pueden agotar la reserva para los siguientes.');
    const complex = order.find(i => values[i] > big && circulation(bank, i) > 0 && current.exchanges[i] > 5);
    if (complex !== undefined) {
      warnings.push(`Para fraccionar ${values[complex].toLocaleString('es-PY')} Gs. se verificó un canje con ${current.exchanges[complex]} fichas menores.`);
    }

    function evaluate(rebuy: number[]) {
      const after = take(bank, rebuy);
      const status = budget >= 0 ? coverage(after) : cashier(config, 2000).coverage(after);
      const score = [...deficits(after, status), count(rebuy), ...rebuy];
      return { rebuy, afterRebuy: status, score };
    }
    // Verify one withdrawal and its remaining bank before spending the rest of
    // the search budget on subsequent rebuys or alternative compositions.
    const first = payments(bank, config.buyIn)[0];
    if (!first) return { ...current, exactRebuys: 0, exactRebuy: null, exactAfterSuggested: 0,
      protectedRebuys: 0, rebuy: null, afterRebuy: null, warnings, limited: budget < 0 };
    let best = evaluate(first);
    const pool = reservePool(bank);
    const conservative = pool && payments(pool, config.buyIn)[0];
    if (conservative) {
      const candidate = evaluate(conservative);
      if (compare(candidate.score, best.score) < 0) best = candidate;
    }
    const exact = rebuys(bank, false);
    const protectedPath = rebuys(bank, true);
    for (const row of payments(bank, config.buyIn, Infinity, 24)) {
      if (budget < 0) break;
      const candidate = evaluate(row);
      if (compare(candidate.score, best.score) < 0) best = candidate;
    }
    // An attractive one-off exchange can strand the next player. Show the
    // first withdrawal of the sequence that actually certifies the count.
    let { rebuy } = best;
    if (protectedPath.first && (protectedPath.paid > 1 || !best.afterRebuy.reserve)) rebuy = protectedPath.first;
    else if (!best.afterRebuy.reserve && exact.paid > 1 && exact.first) rebuy = exact.first;
    const after = take(bank, rebuy);
    // Give the displayed balance the same verification budget it would
    // receive as the opening bank, independently of the ranking workload.
    const { status: afterRebuy, limited } = cashier(config, 100000).inspect(after);
    const protectedRebuys = afterRebuy.reserve ? Math.max(1, protectedPath.paid) : 0;
    // The protected delivery can strand an exact sequence. Show its own
    // continuation and also retain the first payment of the longer run.
    const same = exact.first && compare(exact.first, rebuy) === 0;
    const exactAfterSuggested = Math.max(protectedRebuys - 1, same ? exact.paid - 1 : rebuys(after, false).paid);
    const exactRebuys = Math.max(1 + exactAfterSuggested, exact.paid);
    const exactRebuy = exact.paid > 1 + exactAfterSuggested ? exact.first! : rebuy;
    return { ...current, exactRebuys, exactRebuy, exactAfterSuggested, protectedRebuys,
      rebuy, afterRebuy, warnings, limited: limited || budget < 0 };
  }

  function options(bank: number[], i: number) {
    if (!Number.isInteger(i) || i < 0 || i >= values.length || bank.length !== values.length ||
        bank.some(n => !Number.isSafeInteger(n) || n < 0 || n > 1000) || circulation(bank, i) < 1) return [];
    const value = values[i];
    // Search each essential operation independently of the optional list.
    // Never let its enumeration order or liquidity ranking hide a witness.
    const essential = [payments(bank, value, value)[0]];
    for (const pot of new Set([small, big])) {
      if (value <= pot) continue;
      const witness = cashier(config, 100000).split(bank, value, pot);
      if (witness) essential.push(witness.given);
    }
    const changes = payments(bank, value, value, 48);
    // Preserve homogeneous exchanges even if enumeration reached its shortlist.
    for (const j of order) {
      const n = value / values[j];
      if (n > 1 && Number.isInteger(n) && n <= bank[j]) {
        const row = values.map((_, k) => k === j ? n : 0);
        if (values[j] === big) essential.push(row);
        else if (!changes.some(other => other[j] === n)) changes.push(row);
      }
    }
    for (const row of essential) {
      if (row && !changes.some(other => !compare(row, other))) changes.push(row);
    }
    if (!changes.length && budget < 0) throw Error('Búsqueda de cambio inconclusa. Se alcanzó el límite de cálculo.');
    const ranked = changes.map(row => {
      const after = take(bank, row);
      after[i]++;
      return { row, key: [...bankLiquidity(config, after), count(row), ...row] };
    }).sort((a,b) => compare(a.key, b.key));
    const selected = ranked.slice(0, 8).map(choice => choice.row);
    for (const row of essential) {
      if (row && !selected.some(other => !compare(row, other))) selected.push(row);
    }
    return selected;
  }

  return { report, liquidity, options, coverage, inspect, split, needsSplit, payments };
}

export function bankPot(config: Config, given: number[], amount: number): number[] | null {
  return cashier(config, 100000).payments(given, amount, Infinity, 1, () => true)[0] ?? null;
}

export function needsBlindSplit(config: Config, received: number[]): boolean {
  return cashier(config, 100000).needsSplit(received);
}

export function bankReport(config: Config, bank: number[]) {
  return cashier(config, 100000).report(bank);
}

export function bankLiquidity(config: Config, bank: number[], onLimit?: () => void) {
  return cashier(config, 2000).liquidity(bank, onLimit);
}

export function bankChangeOptions(config: Config, bank: number[], denomination: number) {
  return cashier(config, 100000).options(bank, denomination);
}
