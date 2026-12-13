import { bankChangeOptions, bankLiquidity, bankReport, needsBlindSplit, type BankReport, type BlindChange } from './chip-bank';

import {
  ALLOWED_SCALES, COLOR_VALUES, DENOMS, INITIAL_INVENTORY, blinds,
  chipValues, compare, count, gcd, type Config
} from './chip-values';

export { ALLOWED_SCALES, COLOR_VALUES, DENOMS, INITIAL_INVENTORY, blinds, chipValues, count, type Config };

export class DistributionError extends Error {
  constructor(public readonly code: 'invalid' | 'impossible' | 'inconclusive' | 'families', message: string) {
    super(message);
  }
}

type Budget = { left: number; perFamily: number };
type Grade = {
  row: number[];
  physical: number;
  covered: number;
  small: boolean;
  missing: number;
  quality: number;
  independence: number
};

type Table = {
  rows: Grade[];
  bank: number[];
  coverage: number;
  size: number;
  maxSize: number;
  missing: number;
  small: boolean;
  independence: number;
  quality: number;
  kinds: number
};

const exhausted = Symbol('search budget');
const money = (n: number) => n.toLocaleString('es-PY') + ' Gs.';
export const DEFAULT_CONFIG: Config = { buyIn: 500000, players: 6, bb: 50, automatic: true, small: 5000, big: 10000, pointValue: 1000, mode: 'balanced', inventory: [...INITIAL_INVENTORY] };
export type Result = {
  status: 'verified' | 'limited' | 'provisional';
  bankReport: BankReport;
  reassigned?: boolean;
  config: Config;
  stacks: number[][];
  bank: number[];
  warnings: string[];
  optimal: boolean;
  balanced: boolean;
  reserve: boolean;
  comfort: number;
  bigBlindPayments: number;
  changePayments: number;
  smallBlindDirect: boolean
};

export type Change =
  | { denomination: number; given: number[]; received?: never; pot?: never }
  | (BlindChange & { denomination?: never });
export type Session = { config: Config; stacks: number[][]; changes: Change[] };
export type SavedState = { config: Config; session: Session | null };
export const COLOR_CONFIG: Config = { ...DEFAULT_CONFIG, caseId: 2, chipValues: [...COLOR_VALUES], inventory: [0, 0, 0, 0, 0], pointValue: 1, equivalence: 'manual' };
export const caseId = (c: Config) => c.caseId ?? 1;
export function validValues(v: unknown, unordered = false): v is number[] { return Array.isArray(v) && v.length === 5 && new Set(v).size === 5 && v.every((x, i) => Number.isSafeInteger(x) && x > 0 && (unordered || i === 0 || x > v[i - 1])); }
export function monetaryValue(row: number[], c: Config): number {
  const values = chipValues(c);
  return row.reduce((sum, n, i) => sum + n * values[i], 0);
}

function createEngine(DENOMS: number[], unit?: number) {
  const chain = DENOMS.every((d, i) => i === 0 || d % DENOMS[i - 1] === 0);
  const factor = (c: Config) => c.caseId === 2 ? unit! : c.pointValue;

  const value = (a: number[]) => a.reduce((s, x, i) => s + x * DENOMS[i], 0);
  const subtract = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
  const add = (a: number[], b: number[]) => a.map((x, i) => x + b[i]);
  // Standalone physical-chip arithmetic. No game, profile or statistics dependencies.
  const integer = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n);
  function validCounts(a: unknown): a is number[] { return Array.isArray(a) && a.length === DENOMS.length && a.every(x => integer(x) && x >= 0 && x <= 1000); }
  function validateConfig(c: Config): string[] {
    if (c?.caseId !== undefined && c.caseId !== 1 && c.caseId !== 2) return ['Maletín no válido.'];
    if (c?.caseId === 2 && c.autoValues !== undefined && typeof c.autoValues !== "boolean") return ["Modo de denominaciones inválido."];
    if (c?.caseId === 2 && (!validValues(c.chipValues, c.autoValues === true) || c.pointValue !== 1)) return ['Los cinco valores deben ser guaraníes enteros positivos, distintos y en orden ascendente.'];
    if (!c || !validCounts(c.inventory) || !integer(c.buyIn) || c.buyIn <= 0
      || !integer(factor(c)) || factor(c) <= 0 || !integer(c.players) || c.players < 2 || c.players > 10
      || ![50, 100].includes(c.bb) || !['minimum', 'balanced'].includes(c.mode) || typeof c.automatic !== 'boolean'
      || (!c.automatic && (!integer(c.small) || !integer(c.big) || c.small <= 0 || c.big <= 0))) {
      return ['Revisá los valores. Usá montos enteros positivos, 2–10 jugadores y hasta 1.000 fichas por denominación.'];
    }
    if (![c.buyIn * c.players, value(c.inventory) * factor(c)].every(Number.isSafeInteger)) return ['Los montos superan el rango de cálculo exacto. Reducí la equivalencia o el buy-in.'];
    return [];
  }
  // Bounded change enumeration with pruning, not greedy. All returned vectors are exact.
  function patterns(target: number, stock: number[], cap: number, tick: () => void, visit?: (row: number[]) => void): number[][] {
    const out: number[][] = [], row = DENOMS.map(() => 0);
    const capacity = stock.map((_, i) => value(stock.map((x, j) => j <= i ? x : 0)));
    const emit = () => { const next = [...row]; if (visit) visit(next); else out.push(next); };
    function walk(i: number, left: number, used: number) {
      tick(); if (left < 0 || used > cap || (i >= 0 && left > capacity[i])) return;
      if (left === 0) { emit(); return; }
      if (i < 0 || used + Math.ceil(left / DENOMS[i]) > cap) return;
      if (i === 0) {
        const n = left / DENOMS[0];
        if (Number.isInteger(n) && n <= stock[0] && used + n <= cap) {
          row[0] = n;
          emit();
          row[0] = 0;
        }
        return;
      }
      for (let n = Math.min(stock[i], Math.floor(left / DENOMS[i]), cap - used); n >= 0; n--) { row[i] = n; walk(i - 1, left - n * DENOMS[i], used + n); } row[i] = 0;
    }
    walk(DENOMS.length - 1, target, 0); return out;
  }
  const rank = (a: number[], b: number[]) => count(a) - count(b) || a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
  function canPay(target: number, stock: number[], tick?: () => void) {
    if (!integer(target) || target < 0 || target > value(stock)) return false;
    if (!chain) {
      // Only usable pieces constrain the residue. An empty color cannot make
      // an otherwise impossible fractional bet worth exploring.
      let capacity = 0, unit = 0;
      const prefixes = DENOMS.map((d, i) => {
        if (d <= target && stock[i]) {
          capacity += stock[i] * d;
          unit = gcd(unit, d);
        }
        return { capacity, unit };
      });
      const seen = new Set<string>();
      let visits = 0;
      function find(i: number, left: number): boolean {
        tick?.();
        if (++visits > 100000) {
          if (tick) throw exhausted;
          throw new DistributionError('inconclusive', 'La búsqueda de pago exacto alcanzó su límite.');
        }
        if (left === 0) return true;
        if (i < 0 || left > prefixes[i].capacity || left % prefixes[i].unit) return false;
        if (!i) return true;
        const key = i + ':' + left;
        if (seen.has(key)) return false;
        for (let n = Math.min(stock[i], Math.floor(left / DENOMS[i])); n >= 0; n--)
          if (find(i - 1, left - n * DENOMS[i])) return true;
        seen.add(key);
        return false;
      }
      return find(DENOMS.length - 1, target);
    }
    // Divisibility chain allows exact feasibility greedily; optimization uses enumeration above.
    for (let i = DENOMS.length - 1; i >= 0; i--)target -= Math.min(stock[i], Math.floor(target / DENOMS[i])) * DENOMS[i];
    return target === 0;
  }
  function canFundPayments(row: number[], payments: number[], tick: () => void = () => { }): boolean {
    if (payments.reduce((s, n) => s + n, 0) > value(row) || payments.some(n => !canPay(n, row))) return false;
    // Fast constructive proof for the common case; retain exhaustive fallback.
    const remaining = [...row]; let paid = true;
    for (const amount of [...payments].sort((a, b) => b - a)) {
      let left = amount;
      for (let i = DENOMS.length - 1; i >= 0; i--) {
        const n = Math.min(remaining[i], Math.floor(left / DENOMS[i]));
        remaining[i] -= n;
        left -= n * DENOMS[i];
      }
      if (left) { paid = false; break; }
    }
    if (paid) return true;
    const failed = new Set<string>();
    function visit(stock: number[], index: number): boolean {
      tick(); if (index === payments.length) return true;
      const key = index + ':' + stock.join(','); if (failed.has(key)) return false;
      const options = patterns(payments[index], stock, count(stock), tick).sort(rank);
      for (const payment of options) if (visit(subtract(stock, payment), index + 1)) return true;
      failed.add(key); return false;
    }
    return visit(row, 0);
  }
  // Count disjoint payments, not just whether their combined amount is payable.
  function paymentCounter(amount: number, limit: number, inventory: number[], tick: () => void) {
    const optionsStock = inventory.map((n, i) => Math.min(n, Math.floor(amount / DENOMS[i])));
    const direct = DENOMS.indexOf(amount);
    const usable = DENOMS.filter((d, i) => d < amount && optionsStock[i] > 0);
    const divisible = usable.every((d, i) => i === 0 || d % usable[i - 1] === 0);
    const memo = new Map<string, number>();
    let options: number[][] | undefined;
    function combined(stock: number[], want: number): number {
      want = Math.min(want, Math.floor(value(stock) / amount));
      if (!want) return 0;
      const key = want + ':' + stock.join(',');
      const previous = memo.get(key); if (previous !== undefined) return previous;
      const remaining = [...stock]; let paid = 0;
      for (; paid < want; paid++) {
        let left = amount;
        for (let i = DENOMS.length - 1; i >= 0; i--) { const n = Math.min(remaining[i], Math.floor(left / DENOMS[i])); remaining[i] -= n; left -= n * DENOMS[i]; }
        if (left) break;
      }
      if (paid < want && !divisible) {
        options ??= patterns(amount, optionsStock.map((n, i) => DENOMS[i] < amount ? n : 0), count(optionsStock), tick).sort(rank);
        for (const row of options) {
          tick(); if (row.some((n, i) => n > stock[i])) continue;
          paid = Math.max(paid, 1 + combined(subtract(stock, row), want - 1));
          if (paid === want) break;
        }
      }
      if (memo.size < 20000) memo.set(key, paid);
      return paid;
    }
    return (row: number[], requested = limit) => {
      const singles = direct < 0 ? 0 : Math.min(row[direct], requested), pending = requested - singles;
      if (!pending) return singles;
      const stock = row.map((n, i) => DENOMS[i] < amount ? Math.min(n, optionsStock[i] * pending) : 0);
      return singles + combined(stock, pending);
    };
  }
  // The unit is the GCD of the values. Always reconstruct a physical vector,
  // including when a large target makes a dense DP impractical.
  function minimumStack(target: number, stock: number[], tick: () => void) {
    if (target === 0) return DENOMS.map(() => 0);
    if (target > value(stock)) return null;
    const greedy = DENOMS.map(() => 0);
    let rest = target;
    for (let i = stock.length - 1; i >= 0; i--) {
      greedy[i] = Math.min(stock[i], Math.floor(rest / DENOMS[i]));
      rest -= greedy[i] * DENOMS[i];
    }
    if (chain) return rest ? null : greedy;
    if (target > 10000) {
      if (!rest) return greedy;
      // Stop on the first witness. Only a seed, never a lower bound.
      const found = Symbol();
      let witness: number[] | null = null;
      try {
        patterns(target, stock, count(stock), tick, row => { witness = row; throw found; });
      } catch (error) {
        if (error !== found) throw error;
      }
      return witness;
    }
    const dp = new Array<{ cost: number; row: number[] } | undefined>(target + 1);
    dp[0] = { cost: 0, row: DENOMS.map(() => 0) };
    for (let i = DENOMS.length - 1; i >= 0; i--) {
      let left = Math.min(stock[i], Math.floor(target / DENOMS[i]));
      for (let bundle = 1; left > 0; bundle *= 2) {
        const n = Math.min(bundle, left), amount = n * DENOMS[i];
        left -= n;
        for (let v = target; v >= amount; v--) {
          if ((v & 31) === 0) tick();
          const prev = dp[v - amount];
          if (prev && (!dp[v] || prev.cost + n < dp[v]!.cost)) {
            const row = [...prev.row];
            row[i] += n;
            dp[v] = { cost: prev.cost + n, row };
          }
        }
      }
    }
    return dp[target]?.row ?? null;
  }

  function validateTable(c: Config) {
    const { small, big } = blinds(c);
    if (!integer(small) || !integer(big)) throw new DistributionError('invalid', 'Las ciegas deben ser guaraníes enteros positivos. Ajustá el buy-in o usá ciegas manuales.');
    if (small <= 0 || small > big || big > c.buyIn) throw new DistributionError('invalid', 'La SB debe ser positiva y menor o igual a la BB, y la BB no puede superar el stack.');
    const available = DENOMS.filter((_, i) => c.inventory[i] > 0);
    if (!available.length) throw new DistributionError('invalid', 'Completá el inventario del maletín antes de calcular.');
    const multiple = available.reduce(gcd) * factor(c);
    const residue = c.buyIn % multiple;
    if (residue) throw new DistributionError('impossible',
      'El buy-in no es compatible con la equivalencia y el inventario. Las fichas son múltiplos de ' + money(multiple) +
      ' Sobran ' + money(residue));
    const target = c.buyIn / factor(c), sb = small / factor(c), bb = big / factor(c);
    if (small % multiple || big % multiple || !canPay(sb, c.inventory) || !canPay(bb, c.inventory))
      throw new DistributionError('impossible', 'Las ciegas SB ' + money(small) + ' y BB ' + money(big) + ' son incompatibles con las fichas disponibles.');
    const usable = value(c.inventory.map((n, i) => DENOMS[i] <= target ? n : 0));
    if (usable < target * c.players) throw new DistributionError('impossible',
      'Inventario insuficiente. El valor utilizable es ' + money(usable * factor(c)) + ' y la mesa requiere ' + money(c.buyIn * c.players));
    return { target, sb, bb };
  }

  function search(c: Config, budget: Budget) {
    const { target, sb, bb } = validateTable(c);
    const { inventory, players } = c;
    const fair = inventory.map(n => Math.floor(n / players));
    const minimum = c.mode === 'minimum';
    const unitValue = factor(c);
    const bankConfig = c.caseId === 2 ? { ...c, chipValues: DENOMS.map(d => d * unitValue) } : c;
    const maxSteps = Math.min(budget.left, budget.perFamily);
    let steps = 0;
    const tick = () => {
      if (++steps > maxSteps) throw exhausted;
    };
    const bbGoal = Math.min(5, Math.floor(target / bb));
    const rounds = paymentCounter(bb, bbGoal, inventory, tick);
    const direct = DENOMS.indexOf(bb);
    const depth = target / bb;
    // Choose the nearest *available* intermediate and high denominations.
    // A missing denomination is judged by the bets the player can actually make.
    function closest(low: number, ideal: number, high: number) {
      let best = -1;
      for (let i = 0; i < DENOMS.length; i++) {
        const d = DENOMS[i];
        if (!inventory[i] || d > target || d <= low * bb || d > high * bb) continue;
        if (best < 0 || Math.abs(d - ideal * bb) < Math.abs(DENOMS[best] - ideal * bb)) best = i;
      }
      return best;
    }
    const top = DENOMS.reduce((best, d, i) => d <= target && inventory[i] ? d : best, 0);
    const middle = closest(2, 5, Math.min(8, (top - 1) / bb)), large = closest(8, 10, 15);
    const middleGoal = middle < 0 ? 0 : Math.min(DENOMS[middle] < 4 * bb ? 2 : 3, Math.floor(.4 * target / DENOMS[middle]));
    const largeGoal = large < 0 ? 0 : Math.min(2, Math.floor(.6 * target / DENOMS[large]));
    const intermediate = [2, 3, 4, 5, 10, 15, 20].filter(n => n <= depth).map(n => n * bb);
    const halfBet = bb * 2.5;
    const canOpen = (row: number[], amount: number) => canPay(amount, row, tick);
    function grade(row: number[]): Grade {
      tick();
      const physical = count(row);
      if (minimum) return { row, physical, covered: 0, small: false, missing: 0, quality: 0, independence: 0 };
      const covered = rounds(row);
      const small = canOpen(row, sb);
      const independence = Number(small) + Number(Number.isSafeInteger(halfBet) && halfBet <= target && canOpen(row, halfBet));
      const missing = intermediate.filter(n => n > covered * bb && !canOpen(row, n)).length;
      const singles = Math.min(bbGoal, row[direct] ?? 0);
      const midMissing = Math.max(0, middleGoal - (row[middle] ?? 0));
      const highMissing = Math.max(0, largeGoal - (row[large] ?? 0));
      // Saturate each role. Single-chip bets are valuable across scales, but
      // absent values can be replaced by short, independent combinations.
      let quality = 4 * midMissing + 3 * highMissing;
      for (const multiple of [5, 10]) {
        if (multiple > depth) continue;
        const amount = multiple * bb;
        if (row[DENOMS.indexOf(amount)]) continue;
        const pair = DENOMS.some((d, i) => {
          const j = DENOMS.indexOf(amount - d);
          return row[i] && j >= 0 && row[j] > (i === j ? 1 : 0);
        });
        quality += pair ? 1 : 2;
      }
      if (direct >= 0 && inventory[direct]) quality += 2 * (covered - singles);
      // Preserve working chips as depth increases. Surplus capital fits best
      // above 8 BB, with the physical cost rising for very large piles.
      const capital = row.reduce((s, n, i) => s + (DENOMS[i] > 8 * bb ? n * DENOMS[i] : 0), 0);
      if (DENOMS.some((d, i) => d > 8 * bb && d <= target && inventory[i]))
        quality += Math.ceil(Math.max(0, target / 2 - capital) / (5 * bb));
      const excess = Math.max(0, physical - 25) + 2 * Math.max(0, physical - 30);
      quality += excess;
      return { row, physical, covered, small, missing, quality, independence };
    }
    const compareGrades = (a: Grade, b: Grade) =>
      b.covered - a.covered || a.missing - b.missing || (a.quality + .75 * a.physical) - (b.quality + .75 * b.physical) || compare(a.row, b.row);

    const candidates = new Set<string>();
    let primary: Table | undefined, independent: Table | undefined;
    const pool: Table[] = [];
    function consider(rows: Grade[], bank: number[]) {
      const key = rows.map(x => x.row.join()).sort().join('|');
      if (candidates.has(key)) return;
      const coverage = Math.min(...rows.map(x => x.covered));
      const size = rows.reduce((s, x) => s + x.physical, 0);
      const maxSize = Math.max(...rows.map(x => x.physical));
      const missing = Math.max(...rows.map(x => x.missing));
      const small = rows.every(x => x.small);
      const independence = Math.min(...rows.map(x => x.independence));
      const quality = rows.reduce((s, x) => s + x.quality, 0);
      const kinds = new Set(rows.map(x => x.row.join())).size;
      const table = { rows, bank, coverage, size, maxSize, missing, small, independence, quality, kinds };
      candidates.add(key);
      pool.push(table);
    }
    const equal = (g: Grade) => consider(Array(players).fill(g), inventory.map((n, i) => n - players * g.row[i]));
    function preliminary(t: Table) {
      return minimum ? [t.size] : [-t.coverage, t.missing, t.quality + t.size * .75, t.kinds, t.maxSize, t.size];
    }
    const byQuality = (a: Table, b: Table) => compare(preliminary(a), preliminary(b));
    // The bank depends only on the aggregate withdrawal, not the seat order.
    let interrupted = false;
    const liquidity = new Map<string, number[]>();
    function assess(t: Table) {
      const key = t.bank.join();
      let metrics = liquidity.get(key);
      if (!metrics) {
        metrics = bankLiquidity(bankConfig, t.bank, () => { interrupted = true; });
        liquidity.set(key, metrics);
      }
      return metrics;
    }
    const usable = inventory.map((n, i) => Math.min(n, players * Math.floor(target / DENOMS[i])));
    const smallInventory = players <= 3 && count(usable) <= 60;
    const coversOpening = (t: Table) => t.coverage > 0 && (t.small || !assess(t)[0]);
    function seedAllocation(stock: number[], n: number, requested: number[]) {
      const rows = Array.from({ length: n }, () => DENOMS.map(() => 0));
      let available = stock;
      for (const amount of requested) {
        for (let p = 0; p < n; p++) {
          const payment = minimumStack(amount, available, tick);
          if (!payment) return;
          rows[p] = add(rows[p], payment);
          available = subtract(available, payment);
        }
      }
      for (let p = 0; p < n; p++) {
        const rest = target - value(rows[p]);
        if (rest < 0) return;
        const fill = minimumStack(rest, available, tick);
        if (!fill) return;
        rows[p] = add(rows[p], fill);
        available = subtract(available, fill);
      }
      if (n === 1) equal(grade(rows[0]));
      else consider(rows.map(grade), available);
    }

    // Give each large chip to a seat with the greatest remaining shortfall.
    // This keeps a verified, fairly distributed fallback even when enumerating
    // whole stacks exhausts the budget. Discard incomplete packings.
    function seedByDenomination() {
      const rows = Array.from({ length: players }, () => DENOMS.map(() => 0));
      const bank = [...inventory];
      const due = Array<number>(players).fill(target);
      for (let i = DENOMS.length - 1; i >= 0; i--) {
        while (bank[i]) {
          tick();
          const largest = Math.max(...due);
          if (DENOMS[i] > largest) break;
          const seat = due.indexOf(largest);
          rows[seat][i]++;
          bank[i]--;
          due[seat] -= DENOMS[i];
        }
      }
      if (due.every(amount => amount === 0)) consider(rows.map(grade), bank);
    }

    // Equal stacks are cheap to enumerate. With uneven stock, also pack
    // individual rows in nondecreasing order to remove seat permutations.
    function mixed() {
      if (!minimum) seedByDenomination();
      const choices: Grade[] = [];
      const seen = new Set<string>();
      // The k largest usable chips give an upper bound for any k-chip
      // withdrawal. If equality holds, the withdrawn multiset is forced.
      const largest = inventory.map(() => 0);
      let due = target * players;
      for (let i = DENOMS.length - 1; i >= 0 && due > 0; i--) {
        if (DENOMS[i] > target) continue;
        largest[i] = Math.min(inventory[i], Math.ceil(due / DENOMS[i]));
        due -= largest[i] * DENOMS[i];
      }
      const lower = count(largest);
      const list = (cap: number) => {
        const tight = due === 0 && cap * players === lower;
        patterns(target, tight ? largest : inventory, cap, tick, row => {
          if (tight && count(row) !== cap) return;
          const key = row.join();
          if (seen.has(key)) return;
          seen.add(key);
          choices.push(grade(row));
        });
        choices.sort(compareGrades);
      };
      function pack(cap: number) {
        const dead = new Set<string>();
        const rows: Grade[] = [];
        let bestSize = minimum ? pool.reduce((m, t) => Math.min(m, t.size), Infinity) : Infinity;
        function visit(bank: number[], start: number, size: number): boolean {
          tick();
          const left = players - rows.length;
          if (!left) {
            consider([...rows], bank);
            if (minimum) bestSize = size;
            return true;
          }
          if (size + left * cap < lower || value(bank) < target * left) return false;
          const key = left + ':' + start + ':' + bank.join();
          if (dead.has(key)) return false;
          let feasible = false;
          for (let i = start; i < choices.length; i++) {
            tick();
            const item = choices[i];
            if (minimum && size + left * item.physical >= bestSize) break;
            if (item.row.some((x, j) => x > bank[j])) continue;
            rows.push(item);
            if (visit(subtract(bank, item.row), i, size + item.physical)) feasible = true;
            rows.pop();
            // Large inventories use a bounded candidate set. Small tables
            // finish the packing search, including nonuniform withdrawals.
            if (!minimum && !smallInventory && pool.length >= initial + 256) return true;
          }
          if (!feasible) dead.add(key);
          return feasible;
        }
        const initial = pool.length;
        visit(inventory, 0, 0);
      }
      const full = Math.min(target, count(inventory) - players + 1);
      if (minimum) {
        if (pool.some(t => t.size === lower)) return;
        const upper = pool.reduce((best, t) => Math.min(best, t.size - players + 1), full);
        list(upper);
        pack(upper);
        return;
      }
      const compact = smallInventory ? full :
        Math.min(full, Math.max(24, Math.ceil(lower / players), Math.ceil(target / top) + 16));
      list(compact);
      // Compare the simplest two-stack mixtures before deep packing. This
      // avoids putting every substituted chip in the last player's stack.
      const front = smallInventory ? [] : choices.slice(0, 24);
      for (let i = 0; i < front.length; i++) {
        for (const second of front.slice(i + 1)) {
          const first = front[i];
          for (let n = 1; n < players; n++) {
            tick();
            const bank = inventory.map((v, j) => v - n * first.row[j] - (players - n) * second.row[j]);
            if (bank.every(v => v >= 0)) consider([...Array(n).fill(first), ...Array(players - n).fill(second)], bank);
          }
        }
      }
      pack(compact);
      if (compact < full && !pool.some(coversOpening)) {
        list(full);
        pack(full);
      }
    }
    try {
      seedAllocation(fair, 1, []);
      if (!pool.length) seedAllocation(inventory, players, []);
      if (!minimum) {
        const requests = Array<number>(bbGoal).fill(bb);
        if (middle >= 0) requests.push(...Array(middleGoal).fill(DENOMS[middle]));
        if (large >= 0) requests.push(...Array(largeGoal).fill(DENOMS[large]));
        if (requests.reduce((s, n) => s + n, 0) <= target) seedAllocation(fair, 1, requests);
        for (let n = bbGoal; n >= 1; n--) {
          seedAllocation(fair, 1, Array(n).fill(bb));
        }
        // Seed a direct SB and enough independent BBs even if the full
        // enumeration of an unusually large inventory hits the budget.
        if (sb < bb && bbGoal * bb <= target)
          seedAllocation(fair, 1, [sb, bb - sb, ...Array(bbGoal - 1).fill(bb)]);
        const best = pool.slice().sort(byQuality)[0];
        const cap = !smallInventory && best?.coverage === bbGoal
          ? Math.min(count(fair), Math.max(26, best.maxSize + 10)) : count(fair);
        patterns(target, fair, cap, tick, row => equal(grade(row)));
      }
      const current = pool.slice().sort(byQuality)[0];
      if (minimum || smallInventory || !current || current.kinds > 1 || current.coverage < bbGoal
        || current.missing || assess(current).slice(0, 5).some(Boolean)
        || (current.maxSize > 15 && inventory.some((n, i) => n > 0 && n < players && DENOMS[i] <= target && DENOMS[i] > bb * 8))) {
        mixed();
      }
    } catch (error) {
      if (error !== exhausted) throw error;
      interrupted = true;
    }
    budget.left -= Math.min(steps, maxSteps);
    if (!pool.length) {
      if (interrupted) throw new DistributionError('inconclusive', 'La búsqueda alcanzó su límite. Queda por verificar si existe una distribución exacta.');
      throw new DistributionError('impossible', 'No existe un reparto exacto para todos los jugadores con el inventario disponible.');
    }

    // Assess the bank for both shortlists, including representatives with
    // extra change left over. A disjoint SB exchange requires the whole BB.
    pool.sort(byQuality);
    const autonomous = pool.filter(x => x.small).sort((a, b) => b.independence - a.independence || byQuality(a, b));
    const liquid = pool.slice().sort((a, b) => {
      const units = (t: Table) => t.bank.reduce((s, n, i) => s + (DENOMS[i] <= bb ? n * DENOMS[i] : 0), 0);
      return b.coverage - a.coverage || units(b) - units(a) || byQuality(a, b);
    });
    const finalists = new Set(smallInventory ? pool : [...pool.slice(0, 32), ...autonomous.slice(0, 16), ...liquid.slice(0, 10)]);
    if (!minimum && !smallInventory && ![...finalists].some(coversOpening)) {
      const playable = pool.find(coversOpening);
      if (playable) finalists.add(playable);
    }
    let winning: number[] | undefined, selfService: number[] | undefined;
    for (const t of finalists) {
      const [noSB, blocked, short, reserve, difficult, rebuy, protectedRebuy] = assess(t);
      const service = [Number(!t.coverage), Number(!t.small && noSB > 0), -Math.min(3, t.coverage)];
      const utility = t.quality / players;
      const operational = [...service, blocked, -t.coverage, t.missing, difficult,
        reserve, short, rebuy, protectedRebuy];
      // When service and liquidity tie, prefer a single repeatable stack
      // before economizing on pieces. A better mixed table still wins first.
      const quality = [Number(t.kinds > 1), utility + .75 * t.size / players, t.kinds - 1, t.maxSize, t.size];
      const score = minimum ? [t.size] : [...operational, ...quality];
      if (!winning || compare(score, winning) < 0) {
        winning = score;
        primary = t;
      }
      const autonomy = [...service, -t.coverage, blocked, reserve, short, -t.independence, t.missing, difficult, rebuy, protectedRebuy, ...quality];
      if (t.small && (!selfService || compare(autonomy, selfService) < 0)) {
        selfService = autonomy;
        independent = t;
      }
    }
    function result(t: Table): Result {
      const stacks = t.rows.map(g => [...g.row]);
      const bank = t.bank;
      const report = bankReport(bankConfig, bank);
      const warnings = [...report.warnings];
      let checks = 0;
      const verify = () => { if (++checks > 50000) throw exhausted; };
      let bigBlindPayments = t.coverage, changePayments = 0;
      try {
        const countBB = paymentCounter(bb, Math.floor(depth), inventory, verify);
        bigBlindPayments = Math.min(...stacks.map(row => countBB(row)));
        if (bb > sb) changePayments = paymentCounter(bb - sb, count(bank), inventory, verify)(bank);
      } catch (error) {
        if (error !== exhausted) throw error;
        interrupted = true;
      }
      const smallBlindDirect = minimum ? stacks.every(row => canPay(sb, row)) : t.small;
      if (!minimum) {
        if (bigBlindPayments < 2) warnings.push('Hay poca cobertura de BB con este inventario. Algunos pagos pueden requerir cambio.');
        if (!smallBlindDirect && !report.sbImmediate) warnings.push('No se verificó un canje inmediato para pagar la SB.');
      }
      if (t.maxSize > 30) {
        let total = 0;
        try {
          const smallest = minimumStack(target * players, inventory, () => { if (++total > 10000) throw exhausted; });
          if (smallest && count(smallest) > 30 * players && (chain || target * players <= 10000))
            warnings.push('Estas denominaciones y existencias requieren más de 30 fichas por jugador en promedio.');
        } catch (error) { if (error !== exhausted) throw error; }
      }
      const provisional = interrupted || report.limited;
      if (provisional) warnings.push('Reparto exacto. Se alcanzó el límite de búsqueda al comparar opciones o verificar capacidades.');
      const status = provisional ? 'provisional' : warnings.length ? 'limited' : 'verified';
      if (!c.automatic && depth !== c.bb) warnings.push('Las ciegas manuales dan un stack de ' + depth.toLocaleString('es-PY', { maximumFractionDigits: 4 }) + 'bb, distinto de ' + c.bb + 'bb.');
      return {
        config: structuredClone(c), stacks, bank, bankReport: report, warnings, status,
        optimal: minimum && !provisional, balanced: bigBlindPayments > 0, reserve: report.reserve,
        comfort: Math.min(3, bigBlindPayments), bigBlindPayments, changePayments, smallBlindDirect
      };
    }
    const chosen = result(primary!);
    let extra: Result | undefined;
    if (!minimum && independent && independent.coverage > 0 && independent.independence > primary!.independence
      && independent.coverage >= primary!.coverage && independent.missing <= primary!.missing
      && independent.maxSize <= primary!.maxSize + Math.max(3, Math.ceil(bb / sb))) {
      const candidate = result(independent);
      const bank = candidate.bankReport, before = chosen.bankReport;
      if ((!before.reserve || bank.reserve) && (!before.protectedRebuys || bank.protectedRebuys)
        && bank.exchanges.every((n, i) => n || !before.exchanges[i] || candidate.bank[i] === inventory[i]))
        extra = candidate;
    }
    return { chosen, extra, score: winning! };
  }

  function applyChange(bank: number[], change: Change, config?: Config) {
    const i = change?.denomination, given = change?.given;
    if (!validCounts(bank) || !validCounts(given) || given.some((n,j) => n > bank[j]))
      throw Error('Cambio no válido o sin existencias suficientes.');
    let received: number[];
    if (i !== undefined) {
      // Historical one-chip receipts retain their original denomination.
      if (!integer(i) || i < 0 || i >= DENOMS.length || change.received !== undefined || change.pot !== undefined
        || given.some((n,j) => n > 0 && DENOMS[j] >= DENOMS[i]) || value(given) !== DENOMS[i])
        throw Error('Cambio no válido o sin existencias suficientes.');
      received = DENOMS.map((_, j) => Number(i === j));
    } else {
      const { pot } = change;
      if (!config || !validCounts(change.received) || !validCounts(pot) || pot.some((n,j) => n > given[j]))
        throw Error('Cambio de ciega no válido.');
      received = change.received;
      const { small, big } = blinds(config);
      if (small >= big || value(received) * factor(config) !== big || value(given) !== value(received)
        || value(pot) * factor(config) !== small || !needsBlindSplit(config, received))
        throw Error('El canje debe separar la SB y el vuelto de una BB completa.');
    }
    // Both sides must exist independently before the atomic transfer.
    if (config && received.some((n,j) => n > config.inventory[j] - bank[j]))
      throw Error('La ficha recibida no está en circulación.');
    const next = add(subtract(bank, given), received);
    if (!validCounts(next)) throw Error('El banco supera el límite de inventario.');
    return next;
  }
  function sessionBank(s: Session) {
    if (!s || validateConfig(s.config).length || !Array.isArray(s.stacks) || s.stacks.length !== s.config.players
      || s.stacks.some(r => !validCounts(r) || value(r) * factor(s.config) !== s.config.buyIn)
      || !Array.isArray(s.changes) || s.changes.length > 500) throw Error('Reparto confirmado no válido.');
    let bank = s.stacks.reduce((a, r) => subtract(a, r), [...s.config.inventory]);
    if (bank.some(x => x < 0)) throw Error('El reparto excede el inventario.');
    for (const change of s.changes) bank = applyChange(bank, change, s.config);
    return bank;
  }
  function calculate(c: Config) {
    const issue = validateConfig(c)[0];
    if (issue) throw new DistributionError('invalid', issue);
    if (c.caseId !== 2 && !ALLOWED_SCALES.includes(c.pointValue)) throw new DistributionError('invalid', 'Solo se permiten las escalas ×100 y ×1.000.');
    try { return search(c, { left: 200000, perFamily: 200000 }).chosen; }
    catch (error) { throw diagnose(c, error); }
  }
  return {
    validCounts, validateConfig, validateTable, canPay, canFundPayments, calculate, search,
    applyChange, sessionBank, value, subtract, add
  };
}

const base = createEngine(DENOMS);
function engine(c?: Config) {
  if (c?.caseId !== 2) return base;
  const values = validValues(c.chipValues, c.autoValues === true) ? c.chipValues : COLOR_VALUES;
  const unit = values.reduce(gcd);
  return createEngine(values.map(v => v / unit), unit);
}
export const { value, subtract, add, validCounts, canPay, canFundPayments } = base;
export const validateConfig = (c: Config) => engine(c).validateConfig(c);
export const changeOptions = (bank: number[], denomination: number, c: Config = DEFAULT_CONFIG) => bankChangeOptions(c, bank, denomination);
export const applyChange = (bank: number[], change: Change, c?: Config) => engine(c).applyChange(bank, change, c);
export const sessionBank = (s: Session) => engine(s?.config).sessionBank(s);
export function validateState(state: SavedState) {
  if (!state || validateConfig(state.config).length || (state.config.caseId !== 2 && !ALLOWED_SCALES.includes(state.config.pointValue)))
    throw Error('Configuración no válida.');
  if (state.session !== null) {
    if (caseId(state.session.config) !== caseId(state.config)) throw Error('El banco pertenece a otro maletín.');
    sessionBank(state.session);
  }
  return state;
}
export function validateNewSession(session: Session) {
  const { config } = session;
  check(config);
  engine(config).validateTable(config);
  sessionBank(session);
}
function check(c: Config) {
  const issue = validateConfig(c)[0];
  if (issue) throw new DistributionError('invalid', issue);
  if (c.caseId !== 2 && !ALLOWED_SCALES.includes(c.pointValue))
    throw new DistributionError('invalid', 'Solo se permiten las escalas ×100 y ×1.000.');
  const { small, big } = blinds(c);
  if (!Number.isSafeInteger(small) || !Number.isSafeInteger(big))
    throw new DistributionError('invalid', 'Las ciegas deben ser guaraníes enteros positivos. Ajustá el buy-in o usá ciegas manuales.');
  if (small <= 0 || small > big || big > c.buyIn)
    throw new DistributionError('invalid', 'La SB debe ser positiva y menor o igual a la BB, y la BB no puede superar el stack.');
  if (!count(c.inventory)) throw new DistributionError('invalid', 'Completá el inventario del maletín antes de calcular.');
}

// Only offer alternatives with an actual full-table witness. Never mutate the input.
function diagnose(c: Config, error: unknown) {
  if (!(error instanceof DistributionError) || error.code !== 'impossible') return error;
  const { small, big } = blinds(c);
  const numbered = c.caseId !== 2;
  const suffix = numbered ? ' Escalas permitidas ×100 y ×1.000.' : '';
  const variants = numbered ? ALLOWED_SCALES.map(pointValue => ({ ...c, pointValue })) : [c];
  for (const config of variants) {
    const active = chipValues(config).filter((_, i) => c.inventory[i]);
    if (!active.length) continue;
    const step = active.reduce(gcd);
    const low = c.buyIn - c.buyIn % step;
    const nearby = [low, low + step].filter(n => n !== c.buyIn && n >= big && Number.isSafeInteger(n * c.players));
    const sb = Math.max(step, Math.round(small / step) * step);
    const suggestions = [
      { ...config, automatic: false, small, big },
      ...nearby.map(buyIn => ({ ...config, automatic: false, small, big, buyIn })),
      { ...config, automatic: false, small: sb, big: sb * 2 }
    ];
    for (const suggested of suggestions) {
      if (suggested.pointValue === c.pointValue && suggested.buyIn === c.buyIn && suggested.small === small && suggested.big === big) continue;
      try {
        if (validateConfig(suggested).length) continue;
        const { chosen } = engine(suggested).search(suggested, { left: 12000, perFamily: 12000 });
        if (!chosen.bigBlindPayments || (!chosen.smallBlindDirect && !chosen.bankReport.sbImmediate)) continue;
        const scale = numbered ? ' a ×' + suggested.pointValue.toLocaleString('es-PY') : '';
        return new DistributionError('impossible', error.message + suffix + ' Alternativa verificada' + scale +
          ' con buy-in de ' + money(suggested.buyIn) + ', SB ' + money(suggested.small) + ' / BB ' + money(suggested.big) +
          ' (' + (suggested.buyIn / suggested.big).toLocaleString('es-PY', { maximumFractionDigits: 4 }) + 'bb reales).');
      } catch (failure) { if (!(failure instanceof DistributionError)) throw failure; }
    }
  }
  return new DistributionError('impossible', error.message + suffix);
}

export function incompatibleBlinds(c: Config) {
  const b = blinds(c);
  const error = new DistributionError('impossible', 'Ciegas incompatibles de ' + money(b.small) + ' / ' + money(b.big) + '.');
  return (diagnose(c, error) as Error).message;
}
export const calculate = (c: Config) => engine(c).calculate(c);

function families(c: Config) {
  if (c.caseId !== 2) {
    return (c.equivalence === 'manual' ? [c.pointValue] : ALLOWED_SCALES).map(pointValue => ({ ...c, pointValue }));
  }
  if (!c.autoValues) return [c];
  const { small, big } = blinds(c);
  const candidates = new Map<string, Config>();
  function offer(values: number[]) {
    const ordered = [...new Set(values)].sort((a, b) => a - b);
    if (!validValues(ordered) || c.buyIn % ordered.reduce(gcd)) return;
    const candidate = { ...c, chipValues: ordered };
    if (!validateConfig(candidate).length) candidates.set(ordered.join(), candidate);
  }
  // The role of the first chip follows the actual SB or a common change
  // unit. The remaining roles are independent of absolute currency.
  const unit = gcd(gcd(small, big), c.buyIn);
  const roles = [[5, 10, 50], [5, 10, 25], [2.5, 5, 25], [2, 5, 20], [2, 10, 20], [2.5, 10, 50], [5, 20, 50]];
  for (const multiples of roles) {
    const tail = multiples.map(n => n * big);
    offer([small, big, ...tail]);
    offer([unit, big, ...tail]);
  }
  offer([big, 2 * big, 5 * big, 10 * big, 50 * big]);
  offer([unit, small, big, 5 * big, 25 * big]);
  offer([small / 2, small, big, 5 * big, 25 * big]);
  offer([big / 4, big, 5 * big, 10 * big, 50 * big]);
  offer([unit, big, 5 * big, 10 * big, c.buyIn]);
  const ladder: number[] = [];
  for (let step = 1; step <= c.buyIn && step <= Number.MAX_SAFE_INTEGER / 5; step *= 10)
    for (const n of [1, 2, 5]) ladder.push(n * step);
  for (let i = 0; i + 4 < ladder.length; i++) {
    const low = ladder[i];
    if (low > small || low < small / 10 || unit % low) continue;
    for (const offsets of [[0, 1, 2, 3, 4], [0, 1, 2, 4, 5], [0, 1, 2, 4, 6]])
      if (i + offsets[4] < ladder.length) offer(offsets.map(j => ladder[i + j]));
  }
  return [...candidates.values()];
}

// Last resort when the usual ladders leave a seat unable to post even one BB.
// Fund an opening with red and green, then let one black or a short stack of
// blues carry the same remainder. Keep change in units of the actual blinds.
function capitalFamilies(c: Config) {
  const { small, big } = blinds(c);
  const [, red, green, blue, black] = c.inventory;
  const singles = Math.min(5, Math.floor(red / c.players));
  const options: Config[] = [];
  if (!singles || green < c.players) return options;
  const [bets, middle] = singles >= 3 && singles < 5 ? [3, 2] : [singles, 5];
  const capital = c.buyIn - (bets + middle) * big;
  for (const copies of [3, 2]) {
    if (blue + copies * black < copies * c.players) continue;
    const part = capital / copies;
    const chipValues = [small, big, middle * big, part, capital];
    if (validValues(chipValues) && part % gcd(small, big) === 0) options.push({ ...c, chipValues });
  }
  return options;
}

type Recommendation = { label: string; reason: string; result: Result };
type Solution = ReturnType<typeof base.search>;

// Try a limited remapping only as a visibly separate offer. The solver
// runs in ascending value order; all public quantities use physical order.
function remapping(c: Config, original: Solution | undefined, budget: Budget) {
  const { big, small } = blinds(c);
  const values = [small, big, 5 * big, 10 * big, 50 * big];
  if (!validValues(values) || c.buyIn < 50 * big || !budget.left) return;
  const p = c.players;
  const demand = [2 * Math.ceil(p / 2), 5 * p, 3 * p, 3 * p, Math.floor(c.buyIn / (50 * big) - 1) * p];
  if (demand.every((n, i) => n <= c.inventory[i])) return;
  const available = c.inventory.map((_, i) => i);
  const mapping = Array<number>(5);
  // Assign scarce roles first, preferring their conventional color.
  for (const role of [1, 2, 3, 4, 0].sort((a, b) => demand[b] - demand[a])) {
    const candidates = available.filter(i => c.inventory[i] >= demand[role]);
    if (!candidates.length) return;
    const color = candidates.includes(role) ? role : candidates.sort((a, b) => c.inventory[b] - c.inventory[a])[0];
    mapping[role] = color;
    available.splice(available.indexOf(color), 1);
  }
  const config = { ...c, chipValues: values, inventory: mapping.map(i => c.inventory[i]) };
  if (validateConfig(config).length) return;
  const solution = engine(config).search(config, budget);
  if (original && compare(solution.score, original.score) >= 0) return;
  const result = solution.chosen;
  const physical = (row: number[]) => c.inventory.map((_, i) => row[mapping.indexOf(i)]);
  result.config = { ...c, chipValues: physical(values) };
  result.bank = physical(result.bank);
  result.stacks = result.stacks.map(physical);
  result.bankReport = bankReport(result.config, result.bank);
  result.reassigned = true;
  return result;
}

export function recommend(input: Config): Recommendation[] {
  const c: Config = { ...input, mode: 'balanced' };
  const auto = c.caseId === 2 && c.autoValues === true;
  // In automatic mode the manual draft may be half-edited. Validate the
  // generated values of each family separately from those hidden inputs.
  check(auto ? { ...c, chipValues: COLOR_VALUES } : c);
  const options = families(c);
  const conventional = options.length;
  if (auto) options.push(...capitalFamilies(c));
  const budget = { left: 500000, perFamily: auto ? 45000 : 200000 };
  let best: Solution | undefined;
  let failure: DistributionError | undefined;
  let incomplete = false;
  for (const [index, config] of options.entries()) {
    if (index === conventional && best?.chosen.bigBlindPayments) break;
    if (budget.left <= 0) { incomplete = true; break; }
    try {
      if (validateConfig(config).length) continue;
      const solution = engine(config).search(config, budget);
      if (!best || compare(solution.score, best.score) < 0) best = solution;
      const r = solution.chosen;
      if (r.status === 'provisional') incomplete = true;
      // The preferred family already fulfils every operating role. Other
      // families are fallbacks, not a reason to perturb a funded base stack.
      if (auto && config === options[0] && r.bigBlindPayments >= 5 && r.status === 'verified'
        && solution.score.slice(0, 11).every(x => x <= 0)) break;
    } catch (error) {
      if (!(error instanceof DistributionError)) throw error;
      if (error.code === 'inconclusive') incomplete = true;
      if (!failure || error.message.includes('insuficiente')) failure = error;
    }
  }
  let reassigned: Result | undefined;
  if (auto) {
    try { reassigned = remapping(c, best, budget); }
    catch (error) {
      if (!(error instanceof DistributionError)) throw error;
      if (error.code === 'inconclusive') incomplete = true;
    }
  }
  const results: Recommendation[] = [];
  if (best) {
    results.push({ label: 'Recomendada', reason: 'Equilibra ciegas, apuestas y cambio en el banco.', result: best.chosen });
    if (best.extra) {
      const { chosen, extra } = best;
      let reason = chosen.smallBlindDirect ? 'Permite apostar 2,5 BB sin cambio.' : 'Permite pagar la SB sin cambio.';
      if (extra.bigBlindPayments < chosen.bigBlindPayments)
        reason += ` Pagos de BB por jugador de ${chosen.bigBlindPayments} a ${extra.bigBlindPayments}.`;
      if (extra.bankReport.sbImmediate < chosen.bankReport.sbImmediate)
        reason += ` Canjes inmediatos del banco de ${chosen.bankReport.sbImmediate} a ${extra.bankReport.sbImmediate}.`;
      results.push({ label: 'Mayor autonomía', reason, result: extra });
    }
  }
  if (reassigned) results.push({ label: 'Reasignación de colores', reason: 'Cambia el valor habitual de algunos colores para aprovechar el stock.', result: reassigned });
  if (!results.length) {
    if (incomplete) throw new DistributionError('inconclusive', 'Búsqueda inconclusa. Se alcanzó el límite antes de verificar un reparto.');
    if (auto) throw new DistributionError('families', 'Sin reparto verificado en las familias automáticas evaluadas. Revisá el inventario o probá valores personalizados.');
    throw diagnose(c, failure ?? new DistributionError('impossible', 'Sin escala compatible con el inventario.'));
  }
  if (incomplete) for (const { result } of results) {
    if (result.status !== 'provisional') result.warnings.push('Se alcanzó el límite de búsqueda en otra opción. El reparto es exacto y provisional.');
    result.status = 'provisional';
  }
  return results;
}
