import type { SavedState } from './chip-calculator';

type Snapshot = { state: SavedState; revision: string|null };
type Write = Snapshot & { replaceSession?: true };
type Operation = Write & { operationId:string };
type Event =
  | { kind:'writing' }
  | { kind:'pending'; warning:string }
  | { kind:'confirmed'; snapshot:Snapshot; recovered:boolean; remote:boolean; error?:string };

// The body and operation id are durable together for this tab. Never replace
// an uncertain write with a new request against the same old revision.
export function createBankSync(endpoint:string, notify:(event:Event)=>void, canEdit:boolean) {
  const key='casa-linda:pending:'+endpoint;
  let pending:Operation|undefined;
  if(canEdit) {
    try {
      const saved=JSON.parse(sessionStorage.getItem(key)??'null');
      if(typeof saved?.operationId==='string' && saved.state) pending=saved;
    } catch { /* A read is still safe. Writes require storage below. */ }
  }
  let snapshot:Snapshot|undefined;
  let active:AbortController|undefined;
  let retry:ReturnType<typeof setTimeout>|undefined;
  let delay=600, uncertain=!!pending, writing=false, disposed=false, checkAfterWrite=false;
  let rejection='';
  if(pending)queueMicrotask(()=>{
    if(!disposed && pending)notify({kind:'pending',warning:'Se está verificando la última operación de esta pestaña.'});
  });

  function forget() {
    pending=undefined;
    try {sessionStorage.removeItem(key);} catch { /* Replaying is idempotent. */ }
  }

  async function refresh(){
    if(disposed)return false;
    if(writing){checkAfterWrite=true;return false;}
    clearTimeout(retry);
    // A focus check can race a save. Only the current request may publish.
    active?.abort();
    const controller=active=new AbortController();
    const {signal}=controller;
    const timeout=setTimeout(()=>controller.abort(),10000);
    const write=pending;
    writing=!!write;
    checkAfterWrite=false;
    try {
      const read=()=>fetch(endpoint,{cache:'no-store',signal});
      let response=write ? await fetch(endpoint,{
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(write),signal
      }) : await read();
      if(write && [400,401,403,409,413,422].includes(response.status)){
        const detail=await response.json().catch(()=>null);
        signal.throwIfAborted();
        rejection=detail?.error || 'Se rechazó la operación. Revisá tus permisos y los datos.';
        forget();
        response=await read();
      }
      if(!response.ok)throw Error();
      let data=await response.json();
      signal.throwIfAborted();
      if(pending && (data?.operationId!==pending.operationId || typeof data.revision!=='string'))throw Error();
      const previous=pending ? data.revision : snapshot?.revision;
      // A focus or reconnect event during a PUT can mean another device
      // advanced the bank while the acknowledgment was in flight.
      if(pending && checkAfterWrite){
        const latest=await read();
        if(!latest.ok)throw Error();
        data=await latest.json();
        signal.throwIfAborted();
      }
      if(!data?.state?.config || (data.revision!==null && typeof data.revision!=='string'))throw Error();
      const remote=previous!==undefined && previous!==data.revision;
      const publish=!snapshot || remote || write || uncertain;
      snapshot={state:data.state,revision:data.revision};
      if(pending)forget();
      const error=rejection;
      rejection='';
      const recovered=uncertain;
      uncertain=false;
      delay=600;
      if(publish)notify({kind:'confirmed',snapshot,recovered,remote,error});
      return !error && !remote;
    } catch {
      if(active!==controller)return false;
      uncertain=true;
      notify({kind:'pending',warning:rejection || (write
        ? 'Todavía no se conoce el resultado de la operación.'
        : 'No se pudo comprobar la última versión del banco.')});
      retry=setTimeout(refresh,delay);
      delay=Math.min(15000,delay*2);
      return false;
    } finally {
      clearTimeout(timeout);
      if(active===controller){active=undefined;writing=false;}
    }
  }

  async function save(input:Write){
    if(disposed || !canEdit || !snapshot || writing || uncertain || pending)return false;
    if(input.revision!==snapshot.revision){
      notify({kind:'confirmed',snapshot,recovered:false,remote:true,error:'El banco cambió. Revisá los datos antes de continuar.'});
      return false;
    }
    try {
      const operation={...input,operationId:crypto.randomUUID()};
      sessionStorage.setItem(key,JSON.stringify(operation));
      pending=operation;
    } catch {
      notify({kind:'confirmed',snapshot,recovered:false,remote:false,error:'No se envió la operación. Habilitá el almacenamiento de sesión para poder recuperarla.'});
      return false;
    }
    notify({kind:'writing'});
    return refresh();
  }

  function dispose(){
    disposed=true;
    clearTimeout(retry);
    active?.abort();
    active=undefined;
  }
  return {save,refresh,dispose};
}
