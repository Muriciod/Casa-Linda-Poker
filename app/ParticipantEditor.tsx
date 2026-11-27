"use client";

import { useState, type FormEvent } from "react";
import { useConfirmation } from "./ConfirmationProvider";

type Identity = { id: string; name: string; nickname?: string };
const corrections = {
  rename: { label: "Nombre", submit: "Guardar corrección", question: "¿Corregir el nombre visible solo en esta partida?" },
  replace: { label: "Reemplazar", submit: "Reemplazar jugador", question: "¿Asignar todos estos movimientos y resultados al jugador seleccionado?" },
  remove: { label: "Eliminar", submit: "Eliminar jugador", question: "¿Quitar a este jugador y sus movimientos de esta mesa? Los totales se recalcularán." },
};
type Action = keyof typeof corrections;

export default function ParticipantEditor({player, roster, temporary, onSave}: {
  player: Identity & { movements: readonly unknown[] }; roster: Identity[]; temporary: boolean;
  onSave: (action: string, value: string) => Promise<void>;
}) {
  const ask = useConfirmation();
  const [action, setAction] = useState<Action>("rename");
  const [value, setValue] = useState(player.nickname || player.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choices: Action[] = temporary ? ["rename", "remove"] : ["rename", "replace", "remove"];
  const current = corrections[action];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !(await ask(current.question, current.submit, action === "remove"))) return;
    setBusy(true);
    setError("");
    try { await onSave(action, value); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="form-grid participant-editor" onSubmit={submit} aria-busy={busy}>
    <fieldset className="edit-picker full" disabled={busy}><legend>Corrección</legend><div>
      {choices.map(choice => <label key={choice}><input type="radio" name="correction" checked={choice === action} onChange={() => {
        setAction(choice); setValue(choice === "rename" ? player.nickname || player.name : ""); setError("");
      }} /><span>{corrections[choice].label}</span></label>)}
    </div></fieldset>
    {action === "rename" && <label className="full">Nombre<input required maxLength={80} value={value} disabled={busy} onChange={e => setValue(e.target.value)} /><small>Conserva la identidad y estadísticas. No cambia otras partidas.</small></label>}
    {action === "replace" && <label className="full">Jugador correcto<select required value={value} disabled={busy} onChange={e => setValue(e.target.value)}><option value="">Seleccionar jugador</option>{roster.map(p => <option key={p.id} value={p.id}>{p.nickname || p.name}</option>)}</select><small>Se conservan buy-ins, recompras y cash-out.</small></label>}
    {action === "remove" && <p className="warning-box full">Se quitará solo esta participación. Tiene {player.movements.length} movimientos registrados; se retirarán de los totales de esta mesa. Su perfil y otras partidas se conservan.</p>}
    {error && <p className="form-error full" role="alert">{error}</p>}
    <button className={`full ${action === "remove" ? "danger" : "primary"}`} disabled={busy || (action !== "remove" && !value.trim())}>{busy ? "Guardando…" : current.submit}</button>
  </form>;
}
