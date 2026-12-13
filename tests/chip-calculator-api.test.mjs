import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {DatabaseSync} from 'node:sqlite';import ts from 'typescript';
const sqlite=new DatabaseSync(':memory:');sqlite.exec("CREATE TABLE poker_settings (key TEXT PRIMARY KEY,value TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);INSERT INTO poker_settings(key,value) VALUES ('unrelated','preserve');");let admin=true;
const db={prepare(sql){const statement=(values=[])=>({bind:(...v)=>statement(v),first:async()=>sqlite.prepare(sql).get(...values)??null});return statement();}};
async function module(path,deps={}){const source=readFileSync(new URL(path,import.meta.url),'utf8').replace(/^import .*;$/gm,'');const key='__calc'+Math.random().toString(36).slice(2);globalThis[key]=deps;const js=ts.transpileModule(`const {${Object.keys(deps).join(',')}}=globalThis.${key};\n`+source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;return import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));}
import { calculator as calc } from './chip-test-helpers.mjs';
const api=await module('../app/api/chip-calculator/route.ts',{...calc,ensureAppSchema:async()=>db,requireAdmin:async()=>{if(!admin)throw new Response('',{status:401});}});
const put=(state,revision,operationId)=>api.PUT(new Request('https://local.test/api/chip-calculator',{method:'PUT',body:JSON.stringify({state,revision,operationId})}));
test.beforeEach(()=>{
  admin=true;
  sqlite.exec("DELETE FROM poker_settings WHERE key IN ('chip_calculator_v1','chip_calculator_case2_v1')");
});
async function openTable(){
  const config={...calc.DEFAULT_CONFIG,mode:'minimum'};
  const state={config,session:{config,stacks:Array.from({length:6},()=>[0,0,0,0,1,0]),changes:[]}};
  const first=await put(state,null,crypto.randomUUID());
  assert.equal(first.status,200);
  const {revision}=await first.json();
  return {state,revision};
}
test('preferences, confirmed inventory and changes persist; stale writes rejected; unrelated settings untouched',async()=>{
 const initial=await (await api.GET()).json();assert.equal(initial.revision,null);assert.deepEqual(initial.state.config.inventory,calc.INITIAL_INVENTORY);
 const config={...initial.state.config,mode:'minimum'},r=calc.calculate(config),session={config,stacks:r.stacks,changes:[]};const state={config,session};const first=await put(state,null);assert.equal(first.status,200);const saved=await first.json();assert.deepEqual((await (await api.GET()).json()).state,state);
 const before=calc.sessionBank(session);const change={denomination:4,given:calc.changeOptions(before,4)[0]};const changed={config,session:{...session,changes:[change]}};assert.equal((await put(changed,saved.revision)).status,200);assert.equal((await put(state,saved.revision)).status,409);const reload=await (await api.GET()).json();assert.deepEqual(reload.state,changed);assert.equal(calc.value(calc.sessionBank(reload.state.session)),calc.value(before));assert.equal((await put(state,reload.revision)).status,200);assert.equal(sqlite.prepare("SELECT value FROM poker_settings WHERE key='unrelated'").get().value,'preserve');
});
test('only admin saves, malformed/negative/invented inventory rejected',async()=>{const saved=await openTable();admin=false;assert.equal((await put(saved.state,saved.revision)).status,401);admin=true;const wrong=structuredClone(saved.state);wrong.session.stacks[0][4]=999;assert.equal((await put(wrong,saved.revision)).status,400);assert.equal((await put({config:{...saved.state.config,inventory:[-1,0,0,0,0,0]},session:null},saved.revision)).status,400);assert.deepEqual((await (await api.GET()).json()).state,saved.state);});
test('backend refuses arbitrary preferences and new arbitrary-scale sessions',async()=>{const saved=await openTable();assert.equal((await put({...saved.state,config:{...saved.state.config,pointValue:60}},saved.revision)).status,400);const forged=structuredClone(saved.state);forged.session.config.pointValue=60;forged.session.config.buyIn=30000;assert.equal((await put(forged,saved.revision)).status,400);assert.deepEqual((await (await api.GET()).json()).state,saved.state);});
test('color case persists independently, retains old banks after editing values and rejects cross-case writes',async()=>{
 const url='https://local.test/api/chip-calculator?case=2',get=async()=> (await api.GET(new Request(url))).json();
 const save=(state,revision)=>api.PUT(new Request(url,{method:'PUT',body:JSON.stringify({state,revision})}));
 const first=await get(),numbered=await (await api.GET()).json();assert.equal(first.revision,null);assert.deepEqual(first.state.config.inventory,[0,0,0,0,0]);
 const config={...first.state.config,inventory:[50,50,50,50,50]},r=calc.calculate(config),state={config,session:{config,stacks:r.stacks,changes:[]}};
 assert.equal((await save(state,null)).status,200);const reload=await get();assert.deepEqual(reload.state,state);assert.deepEqual(await (await api.GET()).json(),numbered);
 const modified={...state,config:{...config,chipValues:[1000,2000,5000,10000,20000],inventory:[60,70,80,90,100]}};assert.equal((await save(modified,reload.revision)).status,200);const newer=await get();assert.deepEqual(newer.state,modified);assert.deepEqual(calc.sessionBank(newer.state.session),r.bank);
 assert.equal((await save(state,reload.revision)).status,409);assert.equal((await put(modified,numbered.revision)).status,400);assert.equal((await save(numbered.state,newer.revision)).status,400);
 admin=false;assert.equal((await save(modified,newer.revision)).status,401);admin=true;
 const wrong={...modified,config:{...modified.config,chipValues:[5000,5000,20000,50000,100000]}};assert.equal((await save(wrong,newer.revision)).status,400);assert.deepEqual((await get()).state,modified);
});

test('new confirmations check real blinds and only explicit replacement changes active denominations',async()=>{
  const {state,revision}=await openTable();
  const config={...calc.DEFAULT_CONFIG,automatic:false,small:20000,big:10000};
  const stacks=calc.calculate(calc.DEFAULT_CONFIG).stacks;
  const invalid={...state,session:{config,stacks,changes:[]}};
  assert.equal((await put(invalid,revision)).status,400);
  const replacement={...state,session:{config:calc.DEFAULT_CONFIG,stacks,changes:[]}};
  assert.equal((await put(replacement,revision)).status,400);
  const send=next=>api.PUT(new Request('https://local.test/api/chip-calculator',{
    method:'PUT',body:JSON.stringify({state:next,revision,replaceSession:true})
  }));
  assert.equal((await send(invalid)).status,400);
  assert.equal((await send(replacement)).status,200);
  const old={...replacement.session,config:{...calc.DEFAULT_CONFIG,pointValue:60,buyIn:30000}};
  const saved=JSON.stringify({...state,session:old});
  sqlite.prepare("UPDATE poker_settings SET value=? WHERE key='chip_calculator_v1'").run(saved);
  const opening=calc.sessionBank(old);
  const change={denomination:3,given:calc.changeOptions(opening,3,old.config)[0]};
  const changed={...state,session:{...old,changes:[change]}};
  assert.equal((await put(changed,saved)).status,200);
  assert.equal(calc.sessionBank(changed.session)[3],opening[3]+1);
});

test('a lost response and simultaneous duplicates acknowledge one persisted operation, even after undo', async()=>{
  const {state,revision}=await openTable();
  const changed=structuredClone(state);
  changed.session.changes.push({denomination:4,given:[0,0,0,5,0,0]});
  const operationId=crypto.randomUUID();
  const send=()=>put(changed,revision,operationId);
  const duplicates=await Promise.all([send(),send()]);
  assert.deepEqual(duplicates.map(r=>r.status),[200,200]);
  const [first,second]=await Promise.all(duplicates.map(r=>r.json()));
  assert.equal(first.operationId,operationId);
  assert.equal(first.revision,second.revision);
  assert.deepEqual(first.state,changed);
  assert.equal((await put(state,first.revision,operationId)).status,409);
  const undone=await (await put(state,first.revision,crypto.randomUUID())).json();
  assert.notEqual(undone.revision,revision);
  const retried=await send();
  assert.equal(retried.status,200);
  const latest=await retried.json();
  assert.deepEqual(latest.state,state);
  assert.equal(latest.revision,undone.revision);
  assert.equal((await put(changed,revision,crypto.randomUUID())).status,409);
  assert.deepEqual((await (await api.GET()).json()).state,state);
});

test('two devices cannot overwrite a bank or revive an obsolete revision by undoing',async()=>{
  const {state,revision}=await openTable();
  const other={...state,session:null};
  const changed=structuredClone(state);
  changed.session.changes.push({denomination:4,given:[0,0,0,5,0,0]});
  const [first,second]=await Promise.all([put(changed,revision,crypto.randomUUID()),put(other,revision,crypto.randomUUID())]);
  assert.deepEqual([first.status,second.status].sort(),[200,409]);
  const current=await (await api.GET()).json();
  assert.deepEqual(current.state,first.ok ? changed : other);
  const restored=await put(state,current.revision,crypto.randomUUID());
  assert.equal(restored.status,200);
  assert.equal((await put(other,revision,crypto.randomUUID())).status,409);
  assert.deepEqual((await (await api.GET()).json()).state,state);
});

test('legacy raw revisions migrate to opaque revisions and invalid operation IDs cannot write',async()=>{
  const state={config:calc.DEFAULT_CONFIG,session:null};
  const raw=JSON.stringify(state);
  sqlite.prepare("INSERT INTO poker_settings(key,value) VALUES ('chip_calculator_v1',?)").run(raw);
  const legacy=await (await api.GET()).json();
  assert.deepEqual(legacy.state,state);
  assert.notEqual(legacy.revision,raw);
  assert.equal((await put(state,legacy.revision,{})).status,400);
  const accepted=await put(state,raw,crypto.randomUUID());
  assert.equal(accepted.status,200);
  const {revision}=await accepted.json();
  assert.notEqual(revision,raw);
  assert.notEqual(revision,legacy.revision);
  assert.equal((await put(state,raw)).status,409);
});

// Drive the same sync client as the UI against the real handlers. Only the
// transport and the tab's storage are local doubles.
async function device(transport){
  const tab=new Map();
  const sessionStorage={
    getItem:key=>tab.get(key)??null,
    setItem:(key,value)=>tab.set(key,value),
    removeItem:key=>tab.delete(key),
  };
  const fetch=async(url,init)=>{
    const send=()=>api[init.method??'GET'](new Request(url,init));
    return transport?transport(init,send):send();
  };
  const {createBankSync}=await module('../lib/chip-bank-sync.ts',{fetch,sessionStorage});
  let last,sync;
  function reload(canEdit=true){
    sync?.dispose();
    sync=createBankSync('https://local.test/api/chip-calculator',event=>{last=event;},canEdit);
    return sync.refresh();
  }
  await reload();
  return {reload,refresh:()=>sync.refresh(),save:input=>sync.save(input),last:()=>last,dispose:()=>sync.dispose()};
}

test('a lost PUT response blocks closure and duplicate clicks until reload reconciles the same movement, then undo works',async t=>{
  const initial=await openTable();
  let drop=true;
  const client=await device(async(init,send)=>{
    const response=await send();
    if(init.method==='PUT' && drop) throw Error('Connection closed after commit');
    return response;
  });
  t.after(client.dispose);
  const changed=structuredClone(initial);
  changed.state.session.changes.push({denomination:4,given:[0,0,0,5,0,0]});
  const first=client.save(changed);
  assert.equal(await client.save(changed),false);
  await first;
  assert.equal(client.last().kind,'pending');
  assert.equal(await client.save({...initial,state:{...initial.state,session:null}}),false);
  const committed=await (await api.GET()).json();
  assert.deepEqual(committed.state,changed.state);
  drop=false;
  await client.reload();
  assert.equal(client.last().kind,'confirmed');
  assert.equal(client.last().snapshot.revision,committed.revision);
  assert.deepEqual(client.last().snapshot.state,changed.state);
  assert.equal(await client.save({state:initial.state,revision:committed.revision}),true);
  assert.deepEqual((await (await api.GET()).json()).state,initial.state);
});

test('a delayed GET cannot replace a later save, and competing devices reconcile a rejected write',async t=>{
  const original=await openTable();
  let delay;
  const one=await device(async(init,send)=>{
    const result=await send();
    if(delay && init.method!=='PUT')await delay.promise;
    return result;
  });
  const two=await device();
  t.after(one.dispose);
  t.after(two.dispose);
  delay=Promise.withResolvers();
  const delayed=one.refresh();
  const changed=structuredClone(original);
  changed.state.session.changes.push({denomination:4,given:[0,0,0,5,0,0]});
  assert.equal(await one.save(changed),true);
  delay.resolve();
  await delayed;
  assert.deepEqual(one.last().snapshot.state,changed.state);
  assert.equal(await two.save({...original,state:{...original.state,session:null}}),false);
  assert.equal(two.last().kind,'confirmed');
  assert.match(two.last().error,/otro dispositivo/i);
  assert.deepEqual(two.last().snapshot.state,changed.state);
});

test('offline before transmission retries automatically and keeps the rejected state distinct',async t=>{
  const original=await openTable();
  let disconnected=true;
  const client=await device(async(init,send)=>{
    if(init.method==='PUT' && disconnected)throw Error('Offline before send');
    return send();
  });
  t.after(client.dispose);
  const closing={...original,state:{...original.state,session:null}};
  await client.save(closing);
  assert.equal(client.last().kind,'pending');
  assert.deepEqual((await (await api.GET()).json()).state,original.state);
  disconnected=false;
  await t.waitFor(()=>assert.equal(client.last().kind,'confirmed'),{timeout:4000});
  assert.deepEqual(client.last().snapshot.state,closing.state);
  assert.deepEqual((await (await api.GET()).json()).state,closing.state);
  const invalid=structuredClone(client.last().snapshot);
  invalid.state.config.inventory[0]=-1;
  assert.equal(await client.save(invalid),false);
  assert.equal(client.last().kind,'confirmed');
  assert.ok(client.last().error);
  assert.deepEqual(client.last().snapshot.state,closing.state);
});

test('pending write stays locked through a slow reload, and a visitor never replays it',async t=>{
  const original=await openTable();
  const gate=Promise.withResolvers();
  let offline=true;
  const client=await device(async(init,send)=>{
    if(init.method==='PUT'){
      if(offline)throw Error('Offline');
      await gate.promise;
    }
    return send();
  });
  t.after(client.dispose);
  const closing={...original,state:{...original.state,session:null}};
  await client.save(closing);
  offline=false;
  await client.reload(false);
  assert.equal(client.last().kind,'confirmed');
  assert.deepEqual(client.last().snapshot,original);
  assert.equal(await client.save(closing),false);
  const resumed=client.reload();
  await Promise.resolve();
  assert.equal(client.last().kind,'pending');
  assert.equal(await client.save(original),false);
  assert.deepEqual((await (await api.GET()).json()).state,original.state);
  gate.resolve();
  await resumed;
  assert.deepEqual(client.last().snapshot.state,closing.state);
});

test('a slow write acknowledgment cannot override a newer device update detected on focus',async t=>{
  const original=await openTable();
  const arrived=Promise.withResolvers(),release=Promise.withResolvers();
  const client=await device(async(init,send)=>{
    const result=await send();
    if(init.method==='PUT'){
      arrived.resolve();
      await release.promise;
    }
    return result;
  });
  t.after(client.dispose);
  const changed=structuredClone(original);
  changed.state.session.changes.push({denomination:4,given:[0,0,0,5,0,0]});
  const saving=client.save(changed);
  await arrived.promise;
  const {revision}=await (await api.GET()).json();
  const closed={...original.state,session:null};
  assert.equal((await put(closed,revision,crypto.randomUUID())).status,200);
  const onFocus=client.refresh();
  release.resolve();
  await Promise.all([saving,onFocus]);
  assert.deepEqual(client.last().snapshot.state,closed);
});

test('a confirmation captured before closing and reopening the identical table cannot overwrite it',async t=>{
  const original=await openTable();
  const client=await device();
  t.after(client.dispose);
  const close={...original.state,session:null};
  const closed=await (await put(close,original.revision,crypto.randomUUID())).json();
  const restored=await (await put(original.state,closed.revision,crypto.randomUUID())).json();
  await client.refresh();
  assert.equal(await client.save({state:close,revision:original.revision}),false);
  assert.deepEqual(client.last().snapshot.state,original.state);
  assert.equal(client.last().snapshot.revision,restored.revision);
  assert.ok(client.last().error);
  assert.deepEqual((await (await api.GET()).json()).state,original.state);
});

test('a pending operation cannot cross admin logins, including the first write to an empty case',async()=>{
  const url='https://local.test/api/chip-calculator';
  const request=(login,body)=>new Request(url,{
    headers:{cookie:'clp_admin='+login},
    ...(body ? {method:'PUT',body:JSON.stringify(body)} : {})
  });
  const read=async login=>(await api.GET(request(login))).json();
  const write=(login,body)=>api.PUT(request(login,body));
  const first=await read('session-a');
  assert.ok(first.revision && !first.revision.includes('session-a'));
  const pending={...first,operationId:crypto.randomUUID()};
  assert.equal((await write('session-b',pending)).status,409);
  const second=await read('session-b');
  const opening=await write('session-b',{...second,operationId:crypto.randomUUID()});
  assert.equal(opening.status,200);
  const saved=await opening.json();
  assert.equal(saved.revision,(await read('session-b')).revision);
  const update={...second,state:{...saved.state,config:{...saved.state.config,players:3}},
    revision:saved.revision,operationId:crypto.randomUUID()};
  assert.equal((await write('session-c',update)).status,409);
  const current=await read('session-c');
  assert.deepEqual(current.state,saved.state);
  assert.equal((await write('session-c',{...update,revision:current.revision,operationId:crypto.randomUUID()})).status,200);
});

test('a pre-upgrade client can still create a first bank with revision null exactly once',async()=>{
  const initial={state:{config:calc.DEFAULT_CONFIG,session:null},revision:null};
  const send=()=>api.PUT(new Request('https://local.test/api/chip-calculator',{
    method:'PUT',headers:{cookie:'clp_admin=legacy-login'},body:JSON.stringify(initial)
  }));
  assert.equal((await send()).status,200);
  assert.equal((await send()).status,409);
  assert.deepEqual((await (await api.GET()).json()).state,initial.state);
});
