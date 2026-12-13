import { requireAdmin } from '../../../lib/admin-auth';
import { ensureAppSchema } from '../../../lib/app-storage';
import { DEFAULT_CONFIG, COLOR_CONFIG, caseId, validateState, validateNewSession, type SavedState } from '../../../lib/chip-calculator';
function selected(request?:Request){const n=request?new URL(request.url).searchParams.get('case'):null;if(n!==null&&n!=='1'&&n!=='2')throw new Response('Maletín no válido',{status:400});return n==='2'?2:1;}
const storageKey=(id:number)=>id===2?'chip_calculator_case2_v1':'chip_calculator_v1';
const headers={'Cache-Control':'private, no-store'};
const json=(body:unknown,status=200)=>Response.json(body,{status,headers});

type Receipt = {id:string; digest:string};
type Snapshot = {state:SavedState; revision:string|null; receipts:Receipt[]};

async function digest(value:string) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

// Scope retry tokens to this login, even before the first bank is saved.
// Only requireAdmin authorizes a write. Never return or persist the cookie.
function clientRevision(request:Request|undefined,revision:string|null) {
  const login=request?.headers.get('cookie')?.match(/(?:^|;\s*)clp_admin=([^;]+)/)?.[1];
  return login ? digest(JSON.stringify(['chip-calculator',login,revision])) : revision;
}

async function load(db:Awaited<ReturnType<typeof ensureAppSchema>>,id:number) {
  const row=await db.prepare('SELECT value FROM poker_settings WHERE key = ?').bind(storageKey(id)).first<{value:string}>();
  const raw=row?.value??null;
  if(raw===null) return {raw,legacy:false,snapshot:{
    state:{config:id===2?COLOR_CONFIG:DEFAULT_CONFIG,session:null},revision:null,receipts:[]
  } as Snapshot};
  const saved=JSON.parse(raw);
  if(saved.version===2 && saved.state) return {raw,legacy:false,snapshot:saved as Snapshot};
  // The original client used the full JSON as its revision. Migrate on first write.
  return {raw,legacy:true,snapshot:{state:saved,revision:await digest(raw),receipts:[]} as Snapshot};
}

export async function GET(request?:Request) {
  try{
    const id=selected(request);
    const {snapshot:{state,revision}}=await load(await ensureAppSchema(),id);
    return json({state,revision:await clientRevision(request,revision)});
  }
  catch(e){if(e instanceof Response)return e;return json({error:'No se pudo recuperar el inventario guardado.'},500);}
}
export async function PUT(request:Request) {
  try{
    await requireAdmin(request);
    const id=selected(request),key=storageKey(id);
    const text=await request.text();if(text.length>250000)return json({error:'La configuración es demasiado grande.'},400);
    let body;
    try{
      body=JSON.parse(text);
      validateState(body.state);
      if(caseId(body.state.config)!==id)throw Error();
      if(body.revision!==null&&typeof body.revision!=='string')throw Error();
      if(body.operationId!==undefined && (typeof body.operationId!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(body.operationId)))throw Error();
    }catch{return json({error:'Revisá la configuración y los movimientos del banco.'},400);}
    const {state,operationId}=body;
    const receipt=operationId ? {id:operationId,digest:await digest(JSON.stringify([body.revision,state,body.replaceSession===true]))} : null;
    const db=await ensureAppSchema();
    const {raw,legacy,snapshot}=await load(db,id);
    async function retryOrConflict(current:Snapshot){
      if(receipt && current.receipts.some(r=>r.id===receipt.id&&r.digest===receipt.digest))
        return json({state:current.state,revision:await clientRevision(request,current.revision),operationId,replayed:true});
      return json({error:'La revisión cambió o la operación ya se usó. Si hubo cambios en otro dispositivo, revisá el banco actualizado antes de continuar.'},409);
    }
    const historical=body.revision===raw && (legacy || (raw===null && !receipt));
    if((!historical && body.revision!==await clientRevision(request,snapshot.revision)) ||
      snapshot.receipts.some(r=>r.id===operationId)) return retryOrConflict(snapshot);
    if(state.session){
      try {
        const previous=snapshot.state.session;
        const session=state.session;
        const continuing=previous&&JSON.stringify(previous.config)===JSON.stringify(session.config)
          &&JSON.stringify(previous.stacks)===JSON.stringify(session.stacks);
        if(previous&&!continuing&&body.replaceSession!==true)
          return json({error:'Confirmá un nuevo reparto para reemplazar la mesa y sus valores.'},400);
        if(!continuing||body.replaceSession===true)validateNewSession(session);
      } catch {
        return json({error:'Revisá las ciegas, los valores y las existencias del reparto.'},400);
      }
    }
    // One compare-and-swap persists the inventory and its receipts atomically.
    // A fresh revision even on undo keeps older retries harmless after receipt expiry.
    const revision=crypto.randomUUID();
    const receipts=receipt ? [...snapshot.receipts.slice(-31),receipt] : snapshot.receipts;
    const next=JSON.stringify({version:2,state,revision,receipts});
    const row=raw===null
      ? await db.prepare('INSERT INTO poker_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING RETURNING key').bind(key,next).first()
      : await db.prepare('UPDATE poker_settings SET value=?, updated_at=CURRENT_TIMESTAMP WHERE key=? AND value=? RETURNING key').bind(next,key,raw).first();
    if(!row)return retryOrConflict((await load(db,id)).snapshot);
    return json({state,revision:await clientRevision(request,revision),operationId});
  }catch(e){if(e instanceof Response)return e;return json({error:'No se pudo verificar el resultado de la operación.'},500);}
}
