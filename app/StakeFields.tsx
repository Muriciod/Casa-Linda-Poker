"use client";

import { amountUnit, type GameMode } from "../lib/game-format";
import { calculateGameStakes, blindNumber, USD_TO_PYG, type EntryCurrency, type BuyInBB } from "../lib/game-stakes";

export default function StakeFields({ mode, amount, currency, buyInBB, onAmount, onCurrency, onBuyInBB }: {
  mode: GameMode; amount: string; currency: EntryCurrency; buyInBB: BuyInBB;
  onAmount: (amount: string) => void; onCurrency: (currency: EntryCurrency) => void; onBuyInBB: (value: BuyInBB) => void;
}) {
  const unitLabel = amountUnit(mode);
  const stakes = calculateGameStakes(Number(amount), currency, buyInBB);
  const updateAmount = (value: string) => onAmount(value);
  return <>
    <label>Buy-in estándar ({currency === "USD" ? "USD" : unitLabel})<input name="buyin" type="number" inputMode={currency === "USD" ? "decimal" : "numeric"} min={currency === "USD" ? "0.01" : "1"} step={currency === "USD" ? "0.01" : "1"} required value={amount} placeholder={currency === "USD" ? "Ej.: 20" : "Ej.: 120000"} onInput={e => updateAmount(e.currentTarget.value)} onChange={e => updateAmount(e.target.value)} /></label>
    {mode === "chips" ? <input type="hidden" name="currency" value="PYG" /> : <fieldset className="currency-picker"><legend>Moneda</legend><div>
      {(["PYG", "USD"] as const).map(unit => <label key={unit}>
        <input type="radio" name="currency" value={unit} checked={currency === unit} onChange={() => onCurrency(unit)} />
        <span>{unit === "PYG" ? "Gs." : "USD"}</span>
      </label>)}
    </div></fieldset>}
    {currency === "USD" && <div className="stake-conversion full" role="status"><strong>1 USD = {blindNumber(USD_TO_PYG)} Gs. · cambio fijo</strong><span>{stakes ? `Buy-in convertido: ${blindNumber(stakes.standardBuyIn)} Gs.` : "Ingresá el buy-in en USD para ver la conversión."}</span><small>La mesa, los cash-outs y las estadísticas se calculan en guaraníes.</small></div>}
    <fieldset className="stake-bb-options full"><legend>El buy-in estándar equivale a</legend>{([100, 50] as const).map(value => <label key={value} className={buyInBB === value ? "selected" : ""}><input type="radio" name="buyInBB" value={value} checked={buyInBB === value} onChange={() => onBuyInBB(value)} /><span><strong>{value} BB</strong><small>{value} ciegas grandes</small></span></label>)}</fieldset>
    <div className="blind-preview full" aria-label="Ciegas iniciales">
      <input type="hidden" name="blinds" value={stakes?.blinds ?? ""} />
      <dl><div><dt>Small blind</dt><dd>{stakes ? blindNumber(stakes.smallBlind) + " " + unitLabel : "—"}</dd></div>
      <div><dt>Big blind</dt><dd>{stakes ? blindNumber(stakes.bigBlind) + " " + unitLabel : "—"}</dd></div></dl>
      <small>BB = buy-in ÷ {buyInBB} · SB = BB ÷ 2</small>
      {currency === "USD" && stakes && <small>Equivalente en USD: {(stakes.smallBlind / USD_TO_PYG).toLocaleString("es-PY", { maximumFractionDigits: 6 })} / {(stakes.bigBlind / USD_TO_PYG).toLocaleString("es-PY", { maximumFractionDigits: 6 })}.</small>}
    </div>
    {amount && !stakes && <p className="full stake-error" role="alert">Ingresá un monto positivo válido{currency === "USD" ? ", con hasta 2 decimales" : `, en ${unitLabel} sin decimales`}.</p>}
  </>;
}
