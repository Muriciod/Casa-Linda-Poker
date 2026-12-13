import test from 'node:test';
import assert from 'node:assert/strict';
import { bank as b, calculator as c } from './chip-test-helpers.mjs';

function config(buyIn, small, big, chipValues, inventory, players = 2) {
  return {...c.COLOR_CONFIG, automatic:false, autoValues:false, buyIn, small, big, chipValues, inventory, players};
}
const casino = config(20000,100,200,[100,200,1000,2000,10000],[80,80,80,80,80],6);
const composite = config(2000,100,400,[100,200,300,500,600],[1,20,1,0,0]);
const amount = (row, cfg) => row.reduce((total,n,i) => total+n*cfg.chipValues[i],0);
const subtract = (row, other) => row.map((n,i) => n-other[i]);

test('P1-01: the sole 3300 + 3300 split survives the menu cutoff and records both parts', () => {
  const cfg = config(33000,3300,6600,[100,400,700,1000,6600],[1,4,8,5,10]);
  const bank = [1,4,8,5,0], given = [1,4,7,0,0];
  const choices = b.bankChangeOptions(cfg, bank, 4);
  assert.ok(choices.some(row => row.join() === given.join()));
  const change = b.bankReport(cfg, bank).sbChange;
  assert.deepEqual(change.given,given);
  assert.deepEqual(change.received,[0,0,0,0,1]);
  assert.equal(amount(change.pot,cfg),3300);
  assert.equal(amount(subtract(given,change.pot),cfg),3300);
  assert.equal(amount(b.bankPot(cfg,given,3300),cfg),3300);
  assert.equal(b.bankPot(cfg,[0,0,8,1,0],3300),null);
  assert.deepEqual(c.applyChange(bank,change,cfg),[0,0,1,5,1]);
});

test('P1-01: preserve a real BB and its difference when splitting a larger chip', () => {
  const cfg = config(200000,1000,1100,[100,1000,2000,4000,40000],[100,100,100,100,10]);
  const choices = b.bankChangeOptions(cfg, [100,100,100,100,0], 4);
  assert.ok(choices.some(row => row[0] >= 11 || (row[0] >= 1 && row[1] >= 1)));
  for (const choice of choices) assert.equal(amount(choice,cfg),40000);
});

test('P1-02: a composite BB is atomic, replayable and reversible, even with older single receipts', () => {
  const bank = [1,0,1,0,0];
  const session = {config:composite,stacks:Array(2).fill([0,10,0,0,0]),changes:[]};
  const r = b.bankReport(composite,bank);
  assert.equal(r.sbImmediate,1);
  assert.equal(r.bbInCirculation,0);
  assert.deepEqual(r.sbChange,{received:[0,2,0,0,0],given:[1,0,1,0,0],pot:[1,0,0,0,0]});
  session.changes.push(r.sbChange);
  assert.deepEqual(c.sessionBank(JSON.parse(JSON.stringify(session))),[0,2,0,0,0]);
  assert.doesNotThrow(()=>c.validateNewSession(session));
  assert.throws(()=>c.sessionBank({...session,changes:[...session.changes,r.sbChange]}));
  session.changes.pop();
  assert.deepEqual(c.sessionBank(session),bank);
  const mixed = {config:casino, stacks:Array(6).fill([0,5,3,3,1]), changes:[
    {denomination:2,given:[0,5,0,0,0]},
    {received:[0,1,0,0,0],given:[2,0,0,0,0],pot:[1,0,0,0,0]}
  ]};
  assert.deepEqual(c.sessionBank(mixed),[78,46,63,62,74]);
  mixed.changes.pop();
  assert.deepEqual(c.sessionBank(mixed),[80,45,63,62,74]);
});

test('P1-02: reject unavailable, malformed, mixed-format and already separable receipts', () => {
  const given = [1,0,1,0,0], change = {received:[0,2,0,0,0],given,pot:[1,0,0,0,0]};
  const bank = [1,0,1,0,0];
  for (const edit of [
    {received:[0,1,0,0,0]}, {received:[0,2.5,0,0,0]}, {received:[1,0,1,0,0]},
    {received:[0,2,0,0]}, {received:[0,3,0,0,0]}, {received:[0,2,-1,0,0]},
    {given:[0,0,1,0,0]}, {pot:[0,0,1,0,0]}, {pot:undefined}, {denomination:1}
  ]) assert.throws(()=>c.applyChange(bank,{...change,...edit},composite));
  assert.throws(()=>c.applyChange([1,19,1,0,0],change,composite),/circulación/);
  const alreadyPaid = {...composite,inventory:[5,20,1,0,0]};
  assert.throws(()=>c.applyChange(bank,{...change,received:[4,0,0,0,0]},alreadyPaid));
  const redundant = c.sessionBank.bind(null, {config:casino,stacks:Array(6).fill([2,4,3,3,1]),
    changes:[{denomination:1,given:[2,0,0,0,0],received:[0,1,0,0,0],pot:[1,0,0,0,0]}]});
  assert.throws(redundant);
});

test('SB liquidity counts only useful circulating inputs, recomputes after exchanges and rebuys', () => {
  for (const [opening,deliveries,immediate] of [[[80,50,62,62,74],40,30],[[68,56,62,62,74],34,24]]) {
    let bank = opening;
    const r = b.bankReport(casino,bank);
    assert.equal(r.sbExchanges,deliveries);
    assert.equal(r.sbImmediate,immediate);
    assert.equal(r.bbInCirculation,immediate);
    assert.equal(r.afterRebuy.sbImmediate,immediate);
    for (let n = immediate; n > 0; n--) {
      const status = b.bankReport(casino,bank);
      assert.equal(status.sbImmediate,n);
      bank = c.applyChange(bank,status.sbChange,casino);
    }
    const empty = b.bankReport(casino,bank);
    assert.equal(empty.sbExchanges,10);
    assert.equal(empty.sbImmediate,0);
    assert.equal(empty.sbChange,null);
    for (let n = 1; n <= 2; n++) {
      bank = c.applyChange(bank,{denomination:2,given:[0,5,0,0,0]},casino);
      assert.equal(b.bankReport(casino,bank).sbImmediate,n*5);
    }
  }
});

test('a homogeneous exchange can replenish BB circulation even if cheaper options dominate', () => {
  const bank = [80,50,62,62,74];
  const options = b.bankChangeOptions(casino,bank,4);
  assert.ok(options.some(row => row.join() === '0,50,0,0,0'));
  assert.deepEqual(b.bankChangeOptions(casino,[80,50,62,62,80],4),[]);
  const after = c.applyChange(bank,{denomination:4,given:[0,50,0,0,0]},casino);
  assert.equal(b.bankReport(casino,after).sbImmediate,40);
});

test('P2-03: the 33rd difference cannot be hidden by the first 32 consuming the only white', () => {
  const cfg = config(65500,100,13100,[100,200,400,500,13100],[1,62,32,1,10]);
  const bank = [1,62,32,1,0], r = b.bankReport(cfg,bank);
  assert.equal(r.sbExchanges,1);
  assert.equal(r.sbImmediate,1);
  assert.equal(r.limited,false);
  assert.deepEqual(r.sbChange.given,[1,1,32,0,0]);
  assert.deepEqual(c.applyChange(bank,r.sbChange,cfg),[0,61,0,1,1]);
  assert.ok(c.changeOptions(bank,4,cfg).some(row => row.join() === r.sbChange.given.join()));
});

test('a partial liquidity comparison signals its own cutoff independently of the final report', () => {
  const cfg = config(100500,1000,1001,[1000,1001,1002,1003,100500],[200,200,200,200,2]);
  let interrupted = 0;
  // The largest chip is in the gap between 100 × 1003 and 101 × 1000.
  b.bankLiquidity(cfg,[200,200,200,200,0],()=>interrupted++);
  assert.equal(interrupted,1);
  b.bankLiquidity(casino,[80,50,62,62,74],()=>interrupted++);
  assert.equal(interrupted,1);
});

test('P2-04: protected delivery and longest demonstrated exact run each have their own first payment', () => {
  const cfg = config(1200,100,200,[100,200,300,400,700],[3,6,2,6,3]);
  const bank = [3,0,2,3,3], r = b.bankReport(cfg,bank);
  assert.equal(r.exactRebuys,3);
  assert.equal(r.protectedRebuys,1);
  assert.deepEqual(r.rebuy,[0,0,0,3,0]);
  assert.equal(r.exactAfterSuggested,1);
  assert.deepEqual(r.exactRebuy,[1,0,0,1,1]);
  assert.deepEqual(subtract(bank,r.exactRebuy.map(n=>3*n)),[0,0,2,0,0]);
  assert.equal(b.bankReport(cfg,subtract(bank,r.rebuy)).exactRebuys,1);
});

test('a batch cannot claim protected rebuys if the first handoff exhausts change', () => {
  const cfg = config(31,1,1,[1,2,8,12,19],[20,4,7,2,4]);
  const session = {config:cfg,stacks:Array(2).fill([4,0,1,0,1]),changes:[]};
  const opening = c.sessionBank(session);
  const r = b.bankReport(cfg,opening);
  assert.ok(r.reserve);
  assert.equal(r.exactRebuys,3);
  // After one 12+19 the extra call still needs a 19. Only after a second
  // withdrawal does it switch to a 12, so checking the final stock is unsafe.
  assert.equal(b.bankReport(cfg,[12,4,5,1,1]).reserve,false);
  assert.equal(b.bankReport(cfg,[12,4,5,0,0]).reserve,true);
  assert.equal(r.protectedRebuys,0);
});
