"use client";
import { MotionNumber } from "./motion";
import { useConfirmation } from "./ConfirmationProvider";
import { useEffect, useMemo, useRef, useState } from 'react';
import { createBankSync } from '../lib/chip-bank-sync';
import { DENOMS, COLOR_CONFIG, COLOR_VALUES, chipValues, monetaryValue, DEFAULT_CONFIG, type Config, type Result, type SavedState, type Session, applyChange, count, subtract, blinds, sessionBank, validateConfig } from '../lib/chip-calculator';
import type { BankReport } from '../lib/chip-bank';
import './chip-calculator.css';
import { DENOMINATION_STORAGE_KEY, denominationPreferences, restoreDenominationPreferences } from '../lib/chip-denomination-preferences';
const names=['Blanca','Roja','Verde','Negra','Morada','Amarilla'];
const colorNames=['Blanca','Roja','Verde','Azul','Negra'];
const chipName=(c:Config,i:number)=>c.caseId===2?colorNames[i]:names[i];
const caseLabel=(c:Config)=>c.caseId===2?'Maletín 2 · Fichas por colores':'Maletín 1 · Fichas numeradas';
const equivalenceLabel=(c:Config)=>c.caseId===2?(c.autoValues?'Valores automáticos':'Valores personalizados'):`1 punto = ${money(c.pointValue)}`;
const chipNumber = new Intl.NumberFormat('es-PY',{maximumFractionDigits:6});
const number=(n:number)=>chipNumber.format(n);
const money=(n:number)=>`${number(n)} Gs.`;
// Original numbered chips, left to right: white, red, green, black, purple, yellow.
const chipPhotoCenters=[97,297,499,699,901,1102];
// Source photo order is white, blue, green, red, black; UI remains white, red, green, blue, black.
// Individual full-rim bounds; the photos have different centers and diameters.
const colorPhotoBounds=['14 19 132 133','438.5 18.5 130 130','295 17 137 137','153 18 135 136','577 20 138 137'];
function Chip({i,config=DEFAULT_CONFIG, physicalOnly=false}: {i:number;config?:Config;physicalOnly?:boolean}) {
 const label=physicalOnly ? `Ficha ${chipName(config,i)}` : `Ficha ${chipName(config,i)}${config.caseId===2?'':` · ${number(DENOMS[i])} puntos`} · ${money(chipValues(config)[i])}`;
 const numbered=config.caseId!==2;
 const bounds=numbered?`${chipPhotoCenters[i]-87} 30 174 174`:colorPhotoBounds[i];
 return <span className="physical-chip physical-chip-photo" role="img" aria-label={label}><svg viewBox={bounds} preserveAspectRatio={numbered?'xMidYMid meet':'none'} aria-hidden="true" focusable="false"><image href={numbered?"/images/chips/numbered.webp":"/images/chips/colors.webp"} width={numbered?1195:725} height={numbered?233:160}/></svg></span>;
}

type Alternative = {label:string; reason:string; result:Result};
type StackGroup = {title:string; stack:number[]};
type BankData = {report:BankReport; options:number[][]; pots:{small:number[]|null;big:number[]|null}[]};
const statusNames = {
  verified: 'Verificado',
  limited: 'Con limitaciones',
  provisional: 'Provisional',
};
const errorNames = {
  impossible:'Reparto imposible',
  inconclusive:'Búsqueda inconclusa',
  families:'Sin familia compatible verificada',
  invalid:'Revisá los datos',
};

function newCalculatorWorker() {
  return new Worker(new URL('../lib/chip-calculator.worker.ts',import.meta.url), {type:'module'});
}

function describeChip(config:Config, i:number) {
  return `${chipName(config,i)} · ${money(chipValues(config)[i])}`;
}

function describeStack(config:Config, stack:number[]) {
  return stack.flatMap((qty,i)=>qty ? [`${qty} × ${describeChip(config,i)}`] : []).join(' + ');
}

function stackGroups(stacks:number[][]):StackGroup[] {
  const groups = new Map<string,number[]>();
  stacks.forEach((stack,i)=>{
    const key = stack.join();
    const players = groups.get(key) ?? [];
    players.push(i+1);
    groups.set(key,players);
  });
  return Array.from(groups.values(), players=>{
    const title = players.length === 1 ? `Jugador ${players[0]}` : `Jugadores ${players.join(', ')} · cada uno`;
    return {title:groups.size === 1 ? 'Cada jugador' : title, stack:stacks[players[0]-1]};
  });
}

function StackCard({config, title, stack}:{config:Config} & StackGroup) {
  const values = chipValues(config);
  return <article className="chip-stack-card">
    <header><h3>{title}</h3><span className="chip-efficiency">{count(stack)} fichas</span></header>
    <div className="chip-stack-lines">
      {stack.map((qty,i)=>qty > 0 && <div key={i}>
        <Chip i={i} config={config}/>
        <span><strong>{qty} × {chipName(config,i)}</strong><small>{money(values[i])} cada una</small></span>
        <b>{money(qty*values[i])}</b>
      </div>)}
    </div>
    <footer><strong><MotionNumber value={monetaryValue(stack,config)} format={money} enter /></strong>
      <span>{number(config.buyIn/blinds(config).big)} BB</span>
    </footer>
  </article>;
}

function smallBlindCoverage(result:Result) {
  if (result.smallBlindDirect) return 'Todos pueden pagar la SB exacta.';
  return result.bankReport.sbImmediate ? 'El banco puede cambiar una BB en circulación para pagar la SB.' : 'Sin canje inmediato verificado para la SB.';
}

function blindCoverage(result:Result) {
  const bb = result.bigBlindPayments
    ? `Cada jugador puede pagar al menos ${result.bigBlindPayments} BB con fichas distintas.`
    : 'Algunos jugadores necesitan cambio para la BB.';
  return `${bb} ${smallBlindCoverage(result)}`;
}

function rebuyCapacity(report:BankReport) {
  return `Recompras verificadas · ${number(report.exactRebuys)} exactas, ${number(report.protectedRebuys)} con reserva de cambio.`;
}

function immediateText(n:number) {
  return n===1 ? '1 canje inmediato para la SB' : `${n} canjes inmediatos para la SB`;
}

function blindStock(report:Pick<BankReport,'sbExchanges'|'bbInCirculation'>) {
  return `Capacidad de entrega del banco · ${report.sbExchanges} veces la SB y el vuelto. Fichas de valor BB en circulación · ${report.bbInCirculation}.`;
}

// Exchanging larger chips for whole BBs increases the available inputs
// without spending any of the smaller chips reserved for SB and change.
function restockPlan(config:Config,bank:number[],report:BankReport) {
  const {big}=blinds(config);
  const values=chipValues(config), bb=values.indexOf(big);
  const gap=report.sbExchanges-report.bbInCirculation;
  if (bb<0 || gap<=0 || report.sbImmediate!==report.bbInCirculation) return;
  let best=0, plan='';
  for (const [i,v] of values.entries()) {
    const units=v/big;
    if (units<=1 || !Number.isInteger(units)) continue;
    const n=Math.min(Math.ceil(gap/units),config.inventory[i]-bank[i],Math.floor(bank[bb]/units));
    const gain=Math.min(n*units,gap);
    if (gain<=best) continue;
    best=gain;
    plan=`Para llegar a ${report.sbImmediate+gain} canjes, fraccioná primero ${n} × ${describeChip(config,i)} por ${n*units} × ${describeChip(config,bb)} en total, una ficha por operación.`;
  }
  return plan;
}

function recordText(title:string, table:Result|Session, bank:number[], report:BankReport, result?:Result) {
  const config = table.config;
  const b = blinds(config);
  const lines = [
    `Casa Linda Poker · ${title}`,
    `${caseLabel(config)} · ${equivalenceLabel(config)}`,
    `${config.players} jugadores · ${money(config.buyIn)} por jugador · ${number(config.buyIn/b.big)} BB`,
    `Ciegas ${money(b.small)} / ${money(b.big)}`,
  ];
  if (result) lines.push(statusNames[result.status]+' · Búsqueda acotada',blindCoverage(result));
  for (const {title,stack} of stackGroups(table.stacks)) {
    lines.push('', `${title} · ${count(stack)} fichas iniciales`);
    stack.forEach((qty,i)=>{
      if (qty) lines.push(`${qty} × ${describeChip(config,i)} = ${money(qty*chipValues(config)[i])}`);
    });
  }
  lines.push('', `Banco · ${count(bank)} fichas · ${money(monetaryValue(bank,config))}`);
  bank.forEach((qty,i)=>lines.push(`${qty} × ${describeChip(config,i)}`));
  if (b.small < b.big) {
    lines.push(immediateText(report.sbImmediate),blindStock(report));
    const plan=restockPlan(config,bank,report);
    if (plan) lines.push(plan);
  }
  lines.push(rebuyCapacity(report),...new Set([...(result?.warnings ?? []),...report.warnings]));
  return lines.join('\n');
}

function BankSummary({config,bank,report}:{config:Config;bank:number[];report:BankReport}) {
  const b = blinds(config);
  const after = report.afterRebuy;
  const plan = restockPlan(config,bank,report);
  const values = chipValues(config);
  const available = (exchanges:number[],stock:number[]) => values.flatMap((v,i)=>
    stock[i] < config.inventory[i] && exchanges[i] > 0 ? [money(v)] : []
  ).join(' · ') || 'Sin canjes verificados';
  return <>
    <div className="chip-bank-metrics">
      <div><small>En el banco</small><b>{money(monetaryValue(bank,config))}</b>
        <span>{number(count(bank))} fichas disponibles</span></div>
      <div><small>Reserva de cambio</small><b>{report.reserve ? 'Cubierta' : 'Limitada'}</b>
        <span>{b.small < b.big ? immediateText(report.sbImmediate) : 'Las dos ciegas son iguales'}</span></div>
      <div><small>Recompras verificadas</small><b>{number(report.exactRebuys)} de {money(config.buyIn)}</b>
        <span>{number(report.protectedRebuys)} con reserva de cambio</span></div>
    </div>
    {report.warnings.map(w=><p key={w} className="chip-warning">{w}</p>)}
    {report.limited && <p className="chip-muted">Búsqueda parcial. Las cifras indican capacidades comprobadas.</p>}
    <details className="chip-analysis no-chip-print">
      <summary>Cambio disponible y próxima recompra</summary>
      {b.small < b.big && <>
        <p>{blindStock(report)}</p>
        <p>Los canjes inmediatos usan fichas distintas de la mesa, sin cambios previos. Verificá quién tiene las fichas necesarias.</p>
        {plan && <p>{plan}</p>}
      </>}
      <p>Fichas en circulación que podés fraccionar ahora</p>
      <strong>{available(report.exchanges,bank)}</strong>
      <p>Las cifras indican lo que el banco puede cubrir ahora. Se vuelven a calcular después de cada movimiento.</p>
      {report.rebuy && after && <>
        <h3>Simulación de una recompra de {money(config.buyIn)}</h3>
        <strong>{describeStack(config,report.rebuy)}</strong>
        <p>Después de esta entrega quedan {report.exactAfterSuggested} recompras exactas verificadas.</p>
        {report.exactRebuy && report.exactRebuys > 1+report.exactAfterSuggested &&
          <p>Para completar la serie de {report.exactRebuys} exactas, empezá en cambio con {describeStack(config,report.exactRebuy)} La reserva puede reducirse.</p>}
        <p>Después de entregarla, la reserva quedaría {after.reserve?'cubierta':'limitada'}.
          {b.small < b.big && ` ${immediateText(after.sbImmediate)}. ${blindStock(after)}`}</p>
        <p>Fichas que podrías fraccionar después</p>
        <strong>{available(after.exchanges,subtract(bank,report.rebuy))}</strong>
      </>}
    </details>
  </>;
}

function useBank(config:Config, bank?:number[], denomination?:number) {
  const [analysis,setAnalysis] = useState<{
    config:Config; bank:number[]; denomination?:number; data?:BankData; error?:string;
  }>();
  useEffect(()=>{
    if (!bank) return;
    const request = {config,bank,denomination};
    const failed = 'No se pudo verificar el banco. Volvé a intentarlo.';
    let worker:Worker;
    try {
      worker = newCalculatorWorker();
      worker.onmessage = ({data})=>{
        setAnalysis(data.error ? {...request,error:data.error} : {...request,data});
        worker.terminate();
      };
      worker.onerror = ()=>{
        setAnalysis({...request,error:failed});
        worker.terminate();
      };
      worker.postMessage({operation:'bank',...request});
    } catch {
      queueMicrotask(()=>setAnalysis({...request,error:failed}));
    }
    return ()=>worker?.terminate();
  },[config,bank,denomination]);
  if (analysis?.config !== config || analysis.bank !== bank) return {};
  return {
    report:analysis.data?.report,
    options:analysis.denomination === denomination ? analysis.data?.options : undefined,
    pots:analysis.denomination === denomination ? analysis.data?.pots : undefined,
    error:analysis.denomination === denomination ? analysis.error : undefined,
  };
}

type BankActions = {
  canEdit:boolean;
  busy:boolean;
  onChange:(session:Session|null, message:string)=>Promise<boolean|undefined>;
};

function betText(config:Config,given:number[],pot:number[]) {
  const change=describeStack(config,subtract(given,pot));
  return `Pozo · ${describeStack(config,pot)} Vuelto · ${change || 'sin vuelto.'}`;
}

function ExchangeEditor({session,bank,busy,onChange,sbChange}:BankActions & {
  session:Session; bank:number[]; sbChange?:BankReport['sbChange'];
}) {
  const ask = useConfirmation();
  const {config,changes} = session;
  const [selected,selectDenomination] = useState<number>();
  const [optionIndex,selectOption] = useState(0);
  const values = chipValues(config);
  const circulating = values.flatMap((v,i)=>config.inventory[i] > bank[i] && v > Math.min(...values) ? [i] : []);
  const denomination = selected !== undefined && circulating.includes(selected) ? selected : undefined;
  const {options,pots,error} = useBank(config,denomination === undefined ? undefined : bank,denomination);
  const given = options?.[optionIndex];
  const pot = pots?.[optionIndex];
  const nextBank = useMemo(()=>given && denomination !== undefined
    ? applyChange(bank,{denomination,given},config)
    : undefined,[config,bank,denomination,given]);
  const preview = useBank(config,nextBank);
  const limit = changes.length >= 500;

  async function changeBlind() {
    if (!sbChange || limit || busy) return;
    const message = `Recibís ${describeStack(config,sbChange.received)} ${betText(config,sbChange.given,sbChange.pot)}`;
    if (await ask(message,'Registrar cambio')) {
      await onChange({...session,changes:[...changes,sbChange]},'Cambio registrado.');
    }
  }

  async function register() {
    if (denomination === undefined || !given || !preview.report) return;
    const message = `Recibís 1 × ${describeChip(config,denomination)} y entregás ${describeStack(config,given)}`;
    if (!await ask(message,'Registrar cambio')) return;
    const updated = {...session,changes:[...changes,{denomination,given}]};
    await onChange(updated,'Cambio registrado.');
  }

  return <div className="chip-change no-chip-print">
    {sbChange && !limit && <>
      <h3>Pagar la ciega pequeña</h3>
      <p>Recibís {describeStack(config,sbChange.received)} {betText(config,sbChange.given,sbChange.pot)}</p>
      <button type="button" className="secondary" disabled={busy} onClick={changeBlind}>Cambiar BB para la SB</button>
    </>}
    <h3>Fraccionar una ficha</h3>
    {!limit && changes.length >= 450 && <p className="chip-warning">Quedan {500-changes.length} registros de cambio en esta sesión. Los canjes indicados miden la capacidad física.</p>}
    {limit ? <p>Alcanzaste los 500 cambios de este banco. Los canjes indicados miden la capacidad física.</p> :
      !circulating.length ? <p>En la mesa solo hay fichas de valor mínimo.</p> :
      <fieldset disabled={busy}>
        <div className="chip-exchange-fields">
          <label>Ficha recibida del jugador
            <select value={denomination ?? ''} onChange={e=>{
              selectDenomination(e.target.value ? Number(e.target.value) : undefined);
              selectOption(0);
            }}>
              <option value="">Elegí una ficha en circulación</option>
              {circulating.map(i=><option value={i} key={i}>{describeChip(config,i)}</option>)}
            </select>
          </label>
          {options && options.length > 0 && <label>Fichas que entrega el banco
            <select value={optionIndex} onChange={e=>selectOption(Number(e.target.value))}>
              {options.map((row,i)=><option key={row.join()} value={i}>
                {pots?.[i].small && 'SB · '}{pots?.[i].big && 'BB · '}{describeStack(config,row)}
              </option>)}
            </select>
          </label>}
        </div>
        {(error || preview.error) && <p role="alert" className="chip-error">{error || preview.error}</p>}
        {denomination !== undefined && !error && !preview.error && <div role="status">
          {options?.length === 0 ? <p className="chip-warning">No hay un canje completo verificado para esa ficha con el banco actual.</p>
            : !given || !preview.report ? <p>Verificando el cambio…</p> :
            <div className="chip-change-preview">
              <div>
                <strong>{describeStack(config,given)} = {money(values[denomination])}</strong>
                {pot?.small && <p>SB · {betText(config,given,pot.small)}</p>}
                {pot?.big && <p>BB · {betText(config,given,pot.big)}</p>}
                {!pot?.small && !pot?.big && <p>Solo fraccionamiento. No se verificó el pago de una ciega con esta entrega.</p>}
                <p>Reserva posterior {preview.report.reserve?'cubierta':'limitada'} · {number(preview.report.protectedRebuys)} recompras con reserva.</p>
                {preview.report.warnings.map(w=><p key={w} className="chip-warning">{w}</p>)}
              </div>
              <button type="button" className="primary" onClick={register}>Registrar cambio</button>
            </div>}
        </div>}
      </fieldset>}
    <div className="chip-actions">
      <button className="secondary" disabled={busy||!changes.length}
        onClick={()=>onChange({...session,changes:changes.slice(0,-1)},'Último cambio deshecho.')}>Deshacer último cambio</button>
      <button className="secondary" disabled={busy} onClick={async ()=>{
        if (await ask('¿Cerrar este banco y borrar su registro de cambios?', 'Cerrar banco', true)) await onChange(null,'Banco cerrado.');
      }}>Cerrar banco</button>
    </div>
  </div>;
}

function Distribution({selection,session,confirm,...actions}:BankActions & {
  selection?:Alternative; session:Session|null; confirm:()=>void;
}) {
  const result = selection?.result;
  const table = session ?? result!;
  const {config,stacks} = table;
  const bank = useMemo(()=>session ? sessionBank(session) : result!.bank,[session,result]);
  const opening = session ? stacks.reduce((stock,row)=>subtract(stock,row),config.inventory) : bank;
  const current = useBank(config,session ? bank : undefined);
  const report = result?.bankReport ?? current.report;
  const b = blinds(config);
  const title = session ? 'Reparto confirmado' : `Simulación · ${selection!.label}`;
  const [exportNotice,setExportNotice] = useState('');
  const groups = stackGroups(stacks);
  const values = chipValues(config);
  const reassigned = result?.reassigned || (config.autoValues && values.some((value,i)=>i > 0 && value < values[i-1]));
  const shareSupported = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function send(share:boolean) {
    if (!report) return;
    const text = recordText(title,table,bank,report,result);
    setExportNotice('');
    try {
      if (share) await navigator.share({title:'Casa Linda Poker · Reparto de fichas',text});
      else {
        await navigator.clipboard.writeText(text);
        setExportNotice('Reparto y banco copiados.');
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      setExportNotice(share?'No se pudo compartir. Usá Copiar reparto.':'Permití el acceso al portapapeles o usá Imprimir reparto.');
    }
  }

  return <>
    <section className="chip-results">
      <div className="chip-section-title">
        <div>
          <h2>{title}</h2>
          <p>{caseLabel(config)} · {equivalenceLabel(config)} · Ciegas {money(b.small)} / {money(b.big)}</p>
        </div>
      </div>
      <div className="chip-result-meta">
        {result && <span>{statusNames[result.status]}</span>}
        <span>{config.players} jugadores</span>
        <span>{count(stacks.flat())} fichas iniciales</span>
        <span>{money(config.buyIn*config.players)} en la mesa</span>
      </div>
      {reassigned && <p className="chip-warning">Colores reasignados. Revisá el valor de cada color en la tabla del banco.</p>}
      {session && config.caseId !== 2 && ![100,1000].includes(config.pointValue) &&
        <p className="chip-warning">Este banco conserva su escala original de {money(config.pointValue)} por punto.</p>}
      {result?.warnings.filter(w=>!report?.warnings.includes(w)).map(w=><p key={w} className="chip-warning">{w}</p>)}
      {result && <p className="chip-muted">Búsqueda acotada. Se verificaron importes y existencias, sin garantía de óptimo global.</p>}
      <div className={groups.length > 1 ? 'chip-cards-grid' : 'chip-single'}>
        {groups.map(group=><StackCard key={group.stack.join()} {...group} config={config}/>)}
        {result && groups.length === 1 && <div className="chip-coverage">
          <h3>Ciegas y cambio</h3>
          <strong>{result.bigBlindPayments} {result.bigBlindPayments===1?'pago':'pagos'} de BB por jugador</strong>
          <p>{smallBlindCoverage(result)}</p>
          {report && <><strong>{report.reserve ? 'Reserva cubierta' : 'Reserva limitada'}</strong>
            <p>{rebuyCapacity(report)}</p></>}
        </div>}
      </div>
      {result && groups.length > 1 && <p className="chip-muted">{blindCoverage(result)}</p>}
      <div className="chip-actions no-chip-print">
        {result && actions.canEdit && <button className="primary" disabled={actions.busy} onClick={confirm}>Confirmar reparto y abrir banco</button>}
        <button className="secondary" disabled={!report} onClick={()=>send(false)}>Copiar reparto</button>
        {shareSupported && <button className="secondary" disabled={!report} onClick={()=>send(true)}>Compartir</button>}
        <button className="secondary" onClick={()=>window.print()}>Imprimir reparto</button>
      </div>
      {exportNotice && <p role="status" className="chip-muted no-chip-print">{exportNotice}</p>}
    </section>
    <section className="chip-bank">
      <div className="chip-section-title">
        <div><h2>{session ? 'Banco confirmado' : 'Banco de la simulación'}</h2>
          <p>{number(count(config.inventory)-count(bank))} fichas en circulación · {number(count(bank))} en el banco</p>
        </div>
      </div>
      <div className="chip-table-scroll">
        <table aria-label="Inventario y fichas en el banco">
          <thead><tr><th>Ficha</th><th>Inventario</th>
            {session && <><th className="chip-table-extra">Repartidas al inicio</th><th className="chip-table-extra">Banco inicial</th></>}
            <th>En mesa</th><th>Banco</th></tr></thead>
          <tbody>{values.map((v,i)=><tr key={i}>
            <th scope="row"><Chip i={i} config={config}/><span>{chipName(config,i)}<small>{money(v)}</small></span></th>
            <td>{config.inventory[i]}</td>
            {session && <><td className="chip-table-extra">{config.inventory[i]-opening[i]}</td><td className="chip-table-extra">{opening[i]}</td></>}
            <td>{config.inventory[i]-bank[i]}</td>
            <td><strong>{bank[i]}</strong></td>
          </tr>)}</tbody>
        </table>
      </div>
      {report ? <BankSummary config={config} bank={bank} report={report}/> :
        current.error ? <p role="alert" className="chip-error">{current.error}</p> : <p role="status">Verificando el banco…</p>}
      {session && actions.canEdit && <ExchangeEditor key={session.changes.length} {...actions} session={session} bank={bank} sbChange={report?.sbChange}/>}
      {session && session.changes.length > 0 && <details className="chip-change no-chip-print">
        <summary>Registro de cambios ({session.changes.length})</summary>
        <ol>{session.changes.map((x,i)=>
          <li key={i}>{x.received ? describeStack(config,x.received) : `1 × ${describeChip(config,x.denomination)}`} → {describeStack(config,x.given)}
            {x.pot && <p>{betText(config,x.given,x.pot)}</p>}</li>)}</ol>
      </details>}
    </section>
  </>;
}

const followSmallBlind=(original:Config):Config=>{
  const c={...original,mode:'balanced' as const};
  if (c.caseId===2) return {...c,autoValues:c.autoValues===true,pointValue:1,equivalence:'manual'};
  const supported = [100,1000].includes(c.pointValue);
  return {...c,pointValue:supported?c.pointValue:1000,equivalence:supported?c.equivalence??'auto':'auto'};
};

export default function ChipCalculator({canEdit}:{canEdit:boolean}) {
  const [selected,setSelected] = useState<1|2>(1);
  const [drafts,setDrafts] = useState<Partial<Record<1|2,Config>>>({});
  const lastCustomValuesRef = useRef([...COLOR_VALUES]);
  const [switchLocked,setSwitchLocked] = useState(false);
  return <div>
    <section className="chip-case-selector no-chip-print">
      <h1>Calculadora de Fichas</h1>
      <div className="chip-mode-picker" role="group" aria-label="Maletín">
        {([1,2] as const).map(id=><button key={id} disabled={switchLocked} aria-pressed={selected===id} onClick={()=>setSelected(id)}>
          <strong>{id===1?'Maletín 1 — Fichas numeradas':'Maletín 2 — Fichas por colores'}</strong>
          <span className="chip-case-rack" aria-hidden="true">
            {(id===1?DENOMS:COLOR_VALUES).map((_,i)=><Chip key={i} i={i} config={id===1?DEFAULT_CONFIG:COLOR_CONFIG}/>)}
          </span>
          <small>{id===1?'6 denominaciones · escalas ×100 y ×1.000':'5 colores · valores configurables'}</small>
        </button>)}
      </div>
    </section>
    <CaseCalculator key={selected} selected={selected} canEdit={canEdit} draft={drafts[selected]} lastCustomValuesRef={lastCustomValuesRef}
      onDraft={config=>setDrafts(old=>({...old,[selected]:config}))} onBusy={setSwitchLocked}/>
  </div>;
}

function CaseCalculator({canEdit,selected,draft,onDraft,onBusy,lastCustomValuesRef}:{canEdit:boolean;selected:1|2;draft?:Config;onDraft:(c?:Config)=>void;onBusy:(b:boolean)=>void;lastCustomValuesRef:{current:number[]}}) {
  const ask = useConfirmation();
  const defaults=selected===2?COLOR_CONFIG:DEFAULT_CONFIG;
  const endpoint='/api/chip-calculator'+(selected===2?'?case=2':'');
  const [config,setConfig]=useState<Config>(()=>followSmallBlind(structuredClone(draft??defaults)));
  const [stored,setStored]=useState<SavedState>(()=>({config:structuredClone(defaults),session:null}));
  const [revision,setRevision]=useState<string|null>(null);
  const bankSync=useRef<ReturnType<typeof createBankSync>|null>(null);
  const [uncertain,setUncertain]=useState('');
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const [errorCode,setErrorCode]=useState<keyof typeof errorNames>();
  const [alternatives,setAlternatives]=useState<Alternative[]>([]);
  const [choice,setChoice]=useState(0);
  const [preferenceNotice,setPreferenceNotice]=useState('');
  const [showConfirmed,setShowConfirmed]=useState(false);
  const [pending,setPending]=useState<'manual'|'automatic'|null>(null);
  const [initialDraft,setInitialDraft]=useState(draft);
  const [reload,setReload]=useState(0);
  const started=useRef(false);
  const result=alternatives[choice]?.result;
  const active=result&&!showConfirmed?null:stored.session;
  const b=blinds(config);
  const automaticValues=selected===2 ? config.autoValues : config.equivalence!=='manual';

  useEffect(()=>{
    let initial=true;
    const sync=createBankSync(endpoint,event=>{
      const locked=event.kind!=='confirmed';
      onBusy(locked);
      setBusy(locked);
      setUncertain(event.kind==='pending' ? event.warning : '');
      if (event.kind!=='confirmed') {
        setNotice('');
        return;
      }
      const data=event.snapshot;
      setStored({...data.state,config:followSmallBlind(data.state.config)});
      if (initial) {
        initial=false;
        let next=initialDraft??data.state.config;
        if (selected===2 && !initialDraft) {
          try {next=restoreDenominationPreferences(next,localStorage.getItem(DENOMINATION_STORAGE_KEY));}
          catch {next=restoreDenominationPreferences(next,null);}
        }
        setConfig(followSmallBlind(next));
      }
      setRevision(data.revision);
      setReady(true);
      if(event.error || event.recovered || event.remote){
        setShowConfirmed(!!data.state.session);
        setErrorCode(undefined);
        setError(event.error??'');
        setNotice(event.error ? '' : event.remote ? 'Banco actualizado desde otro dispositivo.' : 'Estado del banco verificado con el servidor.');
      }
    },canEdit);
    bankSync.current=sync;
    const check=()=>{void sync.refresh();};
    const visible=()=>{if(document.visibilityState==='visible')check();};
    check();
    window.addEventListener('online',check);
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',visible);
    const polling=window.setInterval(visible,30000);
    return ()=>{
      window.clearInterval(polling);
      window.removeEventListener('online',check);
      window.removeEventListener('focus',check);
      document.removeEventListener('visibilitychange',visible);
      sync.dispose();
      bankSync.current=null;
      onBusy(false);
    };
  },[endpoint,initialDraft,reload,selected,canEdit,onBusy]);

  function rememberPreferences(edited:Config) {
    const preferences=denominationPreferences(edited);
    if (!preferences) {
      setPreferenceNotice('Completá los cinco valores en orden ascendente para guardar los cambios.');
      return;
    }
    lastCustomValuesRef.current=preferences.chipValues;
    try {
      localStorage.setItem(DENOMINATION_STORAGE_KEY,JSON.stringify(preferences));
      setPreferenceNotice('Preferencias guardadas en este dispositivo.');
    } catch {
      setPreferenceNotice('No se pudieron guardar las preferencias en este dispositivo.');
    }
  }

  function update(next:Partial<Config>) {
    const edited=followSmallBlind({...config,...next});
    if (next.autoValues !== undefined || next.chipValues) {
      // A partial numeric input is a draft, never a new saved denomination.
      const previous = denominationPreferences(config);
      if (previous) lastCustomValuesRef.current = previous.chipValues;
      if (next.autoValues && !denominationPreferences(edited)) edited.chipValues = [...lastCustomValuesRef.current];
      rememberPreferences(edited);
    }
    setAlternatives([]);
    setChoice(0);
    setConfig(edited);
    onDraft(edited);
    if (started.current) setPending('automatic');
    setError('');
    setErrorCode(undefined);
    setNotice('');
  }

  async function save(state:SavedState,message:string,replaceSession?:true) {
    if (!canEdit || busy || !ready) return;
    setErrorCode(undefined);
    setError('');
    setNotice('');
    const saved=await bankSync.current?.save({state,revision,replaceSession});
    if(saved)setNotice(message);
    return saved;
  }

  useEffect(()=>{
    if (!pending) return;
    let worker:Worker;
    const timer=window.setTimeout(()=>{
      try {
        worker=newCalculatorWorker();
        worker.onmessage=({data})=>{
          setPending(null);
          if (data.error) {
            setErrorCode(data.code);
            setError(data.error);
          }
          else {
            setAlternatives(data.alternatives);
            setChoice(0);
            setShowConfirmed(false);
          }
        };
        worker.onerror=()=>{
          setPending(null);
          setError('No se pudo ejecutar la calculadora. Intentá de nuevo.');
        };
        worker.postMessage(config);
      } catch {
        setPending(null);
        setError('El navegador no pudo iniciar la calculadora.');
      }
    },pending==='manual'?0:350);
    return ()=>{
      window.clearTimeout(timer);
      worker?.terminate();
    };
  },[config,pending]);

  function calculate() {
    started.current=true;
    setAlternatives([]);
    setError('');
    setErrorCode(undefined);
    setNotice('');
    setPending('manual');
  }

  async function confirm() {
    if (!result) return;
    const message=stored.session
      ? '¿Reemplazar el reparto confirmado y su registro de cambios por esta simulación?'
      : '¿Confirmar este reparto y abrir su banco?';
    const mapping=result.reassigned ? ' Los colores quedarán con los valores reasignados.' : '';
    if (!await ask(message+mapping, 'Confirmar reparto', !!stored.session)) return;
    const session={config:result.config,stacks:result.stacks,changes:[]};
    if (await save({...stored,session},'Reparto confirmado. El banco quedó guardado.',true)) setShowConfirmed(true);
  }

  async function refresh() {
    if (ready && !await ask('¿Recargar los datos guardados? Se descartarán los cambios del formulario sin guardar.', 'Recargar datos')) return;
    started.current=false;
    setPending(null);
    setReady(false);
    setError('');
    setErrorCode(undefined);
    setNotice('');
    setAlternatives([]);
    setInitialDraft(undefined);
    onDraft(undefined);
    setStored({config:defaults,session:null});
    setReload(n=>n+1);
  }


  return <section className="chip-calculator">

    <div className="chip-config-panel no-chip-print"><div className="chip-section-title"><div><h2>Configuración</h2></div></div>
      <fieldset disabled={busy||!ready}>
      {selected===2&&<section className="chip-values-editor"><h3>Denominaciones del Maletín 2</h3>
        <div className="chip-mode-picker" role="group" aria-label="Modo de denominación">
          <button type="button" aria-pressed={!config.autoValues} onClick={()=>update({autoValues:false})}><strong>Valores personalizados</strong><small>Usar exactamente los importes que configuraste.</small></button>
          <button type="button" aria-pressed={config.autoValues===true} onClick={()=>update({autoValues:true})}><strong>Valores automáticos (recomendados)</strong><small>Según las ciegas y el inventario.</small></button>
        </div>
        {!config.autoValues?<><div className="chip-inventory-grid">{chipValues(config).map((v,i)=><label key={i}><Chip i={i} config={config}/><strong>{colorNames[i]} · Gs.</strong><input aria-label={`Valor de ficha ${colorNames[i]}`} type="number" inputMode="numeric" min="1" step="1" value={v||''} onChange={e=>update({autoValues:false,chipValues:chipValues(config).map((n,j)=>j===i?Number(e.target.value):n)})}/></label>)}</div>
        <button type="button" className="secondary" onClick={async ()=>{if(await ask('¿Restaurar tus valores personalizados predeterminados? El banco confirmado conserva sus valores.', "Restaurar valores"))update({autoValues:false,chipValues:[...COLOR_VALUES]});}}>Restaurar valores personalizados predeterminados</button></>:<button type="button" className="secondary" onClick={()=>update({autoValues:false})}>Ver o editar mis valores personalizados</button>}
        {preferenceNotice && <p className="chip-muted" role="status">{preferenceNotice}{canEdit?' Usá Guardar configuración para compartirlas entre dispositivos.':''}</p>}
      </section>}
      {selected===2&&!count(config.inventory)&&<p className="chip-warning" role="status">Completá el inventario del Maletín 2 para calcular un reparto exacto. No hay cantidades asignadas.</p>}
      <div className="chip-form-grid">
        <label>Buy-in por jugador · Gs.<input type="number" inputMode="numeric" min="1" step="1" value={config.buyIn||''} onChange={e=>update({buyIn:Number(e.target.value)})}/></label>
        <label>Jugadores<select value={config.players} onChange={e=>update({players:Number(e.target.value)})}>{Array.from({length:9},(_,i)=><option key={i} value={i+2}>{i+2} jugadores</option>)}</select></label>
        <label>Stack inicial<select disabled={!config.automatic} value={config.bb} onChange={e=>update({bb:Number(e.target.value) as 50|100})}><option value={50}>50bb</option><option value={100}>100bb</option></select></label>
      </div><details><summary>Opciones avanzadas</summary><div className="chip-form-grid">{selected===1&&<label>Escala monetaria<select value={config.equivalence==='manual'?String(config.pointValue):'auto'} onChange={e=>update(e.target.value==='auto'?{equivalence:'auto'}:{equivalence:'manual',pointValue:Number(e.target.value)})}><option value="auto">Automático (recomendado)</option><option value="100">Escala baja (×100)</option><option value="1000">Escala alta (×1.000)</option></select></label>}
        <label>Ciegas<select value={config.automatic?'auto':'manual'} onChange={e=>update({automatic:e.target.value==='auto',small:b.small,big:b.big})}><option value="auto">Calcular automáticamente</option><option value="manual">Definir manualmente</option></select></label>
        <label>Small Blind · Gs.<input type="number" inputMode="numeric" min="1" step="1" disabled={config.automatic} value={b.small||''} onChange={e=>update({small:Number(e.target.value)})}/></label>
        <label>Big Blind · Gs.<input type="number" inputMode="numeric" min="1" step="1" disabled={config.automatic} value={b.big||''} onChange={e=>update({big:Number(e.target.value)})}/></label>
      </div></details><div className="chip-stack-preview"><b>{money(config.buyIn)}</b><span>{selected===2?(config.autoValues?'Valores automáticos':'Valores por color'):config.equivalence==='manual'?number(config.buyIn/config.pointValue)+' puntos':'Valor de fichas: automático'}</span><span>{b.big>0?number(config.buyIn/b.big):'—'} BB efectivas</span><small>SB {money(b.small)} · BB {money(b.big)}</small></div>
      <details className="chip-inventory-editor"><summary>Inventario físico <span>{count(config.inventory)} fichas{!automaticValues && ` · ${money(monetaryValue(config.inventory,config))}`}</span></summary><p>Indicá cuántas fichas tenés de cada color. El banco guarda su propio inventario al confirmar.</p><div className="chip-inventory-grid">{chipValues(config).map((d,i)=><label key={i}><Chip i={i} config={config} physicalOnly={automaticValues}/><strong>{chipName(config,i)}</strong><small>{selected===1 ? `${number(DENOMS[i])} pts` : !automaticValues ? money(d) : null}</small><input aria-label={`Cantidad de fichas ${chipName(config,i)}`} type="number" inputMode="numeric" min="0" max="1000" step="1" value={config.inventory[i]} onChange={e=>update({inventory:config.inventory.map((x,j)=>j===i?Number(e.target.value):x)})}/></label>)}</div><button type="button" className="secondary" onClick={async ()=>{if(await ask(selected===2?'¿Vaciar el inventario del formulario del Maletín 2? El banco confirmado no cambia.':'¿Restablecer el inventario del formulario a las 500 fichas originales? El banco confirmado no cambia.', selected === 2 ? "Vaciar inventario" : "Restablecer inventario", true))update({inventory:[...defaults.inventory]});}}>{selected===2?'Vaciar inventario':'Restablecer inventario'}</button></details>
      <div className="chip-actions"><button className="primary" onClick={calculate} disabled={pending==='manual'}>{pending?'Buscando un reparto…':result?'Recalcular reparto':'Calcular reparto'}</button>{canEdit&&<button className="secondary" onClick={()=>{const issues=validateConfig(config);if(issues.length)setError(issues[0]);else void save({...stored,config},'Inventario y preferencias guardados.');}}>Guardar configuración</button>}</div></fieldset>
      {!canEdit&&<p className="chip-muted">Podés simular libremente. Solo el administrador puede guardar la configuración y confirmar movimientos.</p>}
      {!ready&&!error&&!uncertain&&<p role="status">Cargando configuración guardada…</p>}
    </div>

    {uncertain && <div className="chip-error" role="alert">
      <strong>Banco pendiente de verificación. </strong>{uncertain} Los movimientos están bloqueados hasta recuperar el estado confirmado. Se reintentará automáticamente.
      <button className="secondary no-chip-print" onClick={()=>void bankSync.current?.refresh()}>Verificar banco ahora</button>
    </div>}
    {!uncertain && error && <div className="chip-error no-chip-print" role="alert">
      {errorCode && <strong>{errorNames[errorCode]} · </strong>}{error}
      {!errorCode && <button className="secondary" disabled={busy} onClick={refresh}>Recargar datos guardados</button>}
    </div>}
    <p className="chip-notice no-chip-print" role="status">{notice|| (busy&&!uncertain?'Guardando…':'')}</p>
    {!busy && result && stored.session && <div className="chip-mode-picker no-chip-print" role="group" aria-label="Reparto a consultar">
      <button aria-pressed={!showConfirmed} disabled={busy} onClick={()=>setShowConfirmed(false)}>Simulación</button>
      <button aria-pressed={showConfirmed} disabled={busy} onClick={()=>setShowConfirmed(true)}>Banco confirmado</button>
    </div>}
    {!busy && !active && alternatives.length > 1 && <div className="chip-mode-picker chip-alternatives no-chip-print" role="group" aria-label="Alternativas de reparto">
      {alternatives.map((a,i)=><button key={a.label} disabled={busy} aria-pressed={i===choice} onClick={()=>setChoice(i)}>
        <strong>{a.label} · {quantityRange(a.result.stacks)}</strong><small>{a.reason}</small>
      </button>)}
    </div>}
    {!busy && (active || result) && <Distribution
      key={active ? 'session' : choice}
      session={active}
      selection={active ? undefined : alternatives[choice]}
      canEdit={canEdit && ready}
      busy={busy || !!pending}
      onChange={(session,message)=>save({...stored,session},message)}
      confirm={confirm}
    />}
  </section>;
}

function quantityRange(stacks:number[][]) {
  const sizes=stacks.map(count);
  const min=Math.min(...sizes),max=Math.max(...sizes);
  return min===max ? `${min} fichas` : `${min}–${max} fichas`;
}
