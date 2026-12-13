import test from 'node:test';
import assert from 'node:assert/strict';
import {bank, calculator as c} from './chip-test-helpers.mjs';

const colors = {...c.COLOR_CONFIG, buyIn:20000, bb:100, autoValues:true, inventory:[80,80,80,80,80]};
const fixed = {...colors, autoValues:false, chipValues:[100,200,1000,2000,10000]};

test('casino, autonomy and incremental capital share the same blind-based denominations', () => {
  for (const bb of [50,100]) {
    const options = c.recommend({...colors, buyIn:200*bb, bb});
    assert.deepEqual(options.map(o => o.label), ['Recomendada','Mayor autonomía']);
    const [main, independent] = options.map(o => o.result);
    assert.deepEqual(main.config.chipValues, fixed.chipValues);
    assert.deepEqual(main.stacks[0], [0,5,3,3,Number(bb===100)]);
    assert.deepEqual(independent.stacks[0], [2,4,3,3,Number(bb===100)]);
    assert.equal(main.bigBlindPayments, 5);
    assert.equal(independent.bigBlindPayments, 5);
    assert.equal(independent.smallBlindDirect,true);
    assert.equal(main.bankReport.reserve,true);
  }
});

test('numbered stacks and both scales receive the same bank and coverage checks', () => {
  const r = c.recommend(c.DEFAULT_CONFIG)[0].result;
  assert.deepEqual(r.stacks[0],[0,0,0,5,3,3]);
  assert.equal(r.bigBlindPayments,5);
  assert.ok(r.bankReport.sbExchanges>=3);
  for (const pointValue of [100,1000]) {
    const result = c.recommend({...c.DEFAULT_CONFIG, pointValue, equivalence:'manual'})[0].result;
    assert.ok(result.bankReport.exactRebuys >= result.bankReport.protectedRebuys);
    assert.equal(result.config.pointValue,pointValue);
    assert.ok(result.bigBlindPayments>=5);
  }
});

test('a single 100 cannot split 200, and extra autonomy must protect the bank', () => {
  const r=c.recommend({...fixed, players:2,inventory:[1,10,30,6,2]})[0].result;
  assert.equal(r.bankReport.sbExchanges,0);
  assert.equal(r.reserve,false);
  assert.equal(r.status,'limited');
  for (const {result} of c.recommend({...fixed, inventory:[6,60,60,60,60]})) {
    assert.ok(result.bankReport.exchanges[2]>0);
  }
});

test('diagnoses monetary residues, keeps original values and detects inaccessible high chips', () => {
  assert.throws(()=>c.recommend({...fixed,automatic:false,small:100,big:200,buyIn:17350}), /50 Gs/);
  assert.throws(()=>c.recommend({...fixed,players:2,buyIn:1000,automatic:false,small:100,big:200,
    inventory:[2,2,0,0,20]}), /utilizable|utilizables/);
  assert.throws(()=>c.recommend({...fixed,automatic:false,small:100,big:300,chipValues:[200,300,500,1000,3000]}), /SB|ciega/);
});

test('a viable exact mixed table is retained when equal allocations are impossible', () => {
  const r=c.recommend({...fixed,players:8,inventory:[12,36,24,24,8]})[0].result;
  assert.equal(new Set(r.stacks.map(x=>x.join())).size,2);
  assert.ok(r.stacks.every(x=>c.count(x)<=13));
  assert.ok(r.stacks.every(x=>c.monetaryValue(x,r.config)===20000));
});

test('a previewed rebuy can start the protected sequence the bank advertises',()=>{
  const config={...fixed,players:2,buyIn:700,small:100,big:200,automatic:false,
    chipValues:[100,200,600,900,2000],inventory:[15,6,5,8,15]};
  const initial=[13,0,5,8,15];
  const report=bank.bankReport(config,initial);
  assert.equal(report.protectedRebuys,5);
  const remaining=initial.map((n,i)=>n-report.rebuy[i]);
  assert.ok(bank.bankReport(config,remaining).protectedRebuys>=4);
});

test('a partly edited custom draft does not block automatic families or get overwritten',()=>{
  const draft={...colors,chipValues:[0,200,200,300,400]};
  const before=structuredClone(draft);
  assert.deepEqual(c.recommend(draft)[0].result.config.chipValues,fixed.chipValues);
  assert.deepEqual(draft,before);
  assert.throws(()=>c.recommend({...draft,autoValues:false}),{code:'invalid'});
});

test('a different manual depth is informational when all operations are covered',()=>{
  for(const base of [colors,c.DEFAULT_CONFIG]){
    const r=c.recommend({...base,buyIn:30000,small:100,big:200,automatic:false})[0].result;
    assert.ok(r.reserve);
    assert.equal(r.status,'verified');
    assert.ok(r.warnings.some(w=>w.includes('150bb')));
  }
});
