// Optional local benchmark. The slow historical engine stays out of the test suite.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { calculator, bank, tables } from './chip-test-helpers.mjs';

const revision = 'cab10640e4946550864f71f5dbb96915fb90475a';
const source = execFileSync('git', ['show', revision + ':lib/chip-calculator.ts'], { encoding: 'utf8' });
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
});
const previous = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

// Test actual chips from both versions independently of their displayed counters.
function fiveBlinds(chips, big) {
  const working = chips.filter(v => v <= big).sort((a, b) => b - a);
  if (calculator.count(working) < 5 * big) return false;
  const due = Array(5).fill(big);
  function assign(index) {
    if (index === working.length) return due.every(v => !v);
    const seen = new Set();
    const chip = working[index];
    for (let i = 0; i < due.length; i++) {
      if (due[i] < chip || seen.has(due[i])) continue;
      seen.add(due[i]);
      due[i] -= chip;
      if (assign(index + 1)) return true;
      due[i] += chip;
    }
    return assign(index + 1);
  }
  return assign(0);
}

function measure(engine, base) {
  const times = [];
  let chips = 0, five = 0, reserve = 0, bets = 0, casino = 0, diagnosed = 0;
  for (const [buyIn, small, big] of tables) {
    for (let players = 2; players <= 10; players++) {
      const input = structuredClone({ ...base, buyIn, players, small, big, bb: buyIn / big });
      if (base.caseId !== 2 && small === 250) {
        assert.throws(() => engine.recommend(input), /250|ciega/i);
        diagnosed++;
        continue;
      }
      const start = performance.now();
      const { result } = engine.recommend(input)[0];
      times.push(performance.now() - start);
      const values = engine.chipValues(result.config);
      const stacks = result.stacks.map(row => values.flatMap((v, i) => Array(row[i]).fill(v)));
      assert.ok(stacks.every(stack => calculator.count(stack) === buyIn));
      assert.deepEqual(result.stacks.reduce(calculator.subtract, input.inventory), result.bank);
      assert.ok(result.bank.every(n => n >= 0));
      chips += stacks.flat().length / players;
      five += Number(stacks.every(stack => fiveBlinds(stack, big)));
      reserve += Number(bank.bankReport(result.config, result.bank).reserve);
      const target = [1,1,1,1,1,5,5,5,10,10,10];
      if (input.bb === 100) target.push(50);
      casino += Number(stacks.every(stack => stack.map(v => v / big).sort((a,b) => a-b).join() === target.join()));
      const payable = stacks.map(stack => {
        const reachable = new Set([0]);
        for (const v of stack) for (const n of [...reachable]) if (n + v <= 20 * big) reachable.add(n + v);
        return reachable;
      });
      for (let n = 1; n <= 20; n++) if (payable.every(set => set.has(n * big))) bets++;
    }
  }
  times.sort((a,b) => a-b);
  const p95 = times[Math.ceil(times.length * .95) - 1];
  return { exact: times.length, diagnosed, five, reserve, bets, casino,
    average: (chips / times.length).toFixed(2), p95ms: p95.toFixed(2) };
}

for (const base of [
  { ...calculator.DEFAULT_CONFIG, equivalence: 'auto' },
  { ...calculator.COLOR_CONFIG, inventory: [80,80,80,80,80], autoValues: true }
]) {
  console.log('Maletín', base.caseId ?? 1);
  console.table({ cab1064: measure(previous, base), local: measure(calculator, base) });
}
