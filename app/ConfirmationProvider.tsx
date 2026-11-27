"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { dismissPanel } from "./motion";

type Prompt = { message: string; action: string; destructive: boolean };
type Ask = (message: string, action: string, destructive?: boolean) => Promise<boolean>;
const Context = createContext<Ask | null>(null);

export function useConfirmation() {
  const ask = useContext(Context);
  if (!ask) throw new Error("Falta el proveedor de confirmaciones.");
  return ask;
}

export default function ConfirmationProvider({children}: {children: ReactNode}) {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<((accepted: boolean) => void) | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (prompt && !dialog.current?.open) dialog.current?.showModal();
  }, [prompt]);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);

  const ask: Ask = (message, action, destructive = false) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise(resolve => {
      pending.current = resolve;
      setPrompt({message, action, destructive});
    });
  };
  function cancel() { dismissPanel(dialog.current, () => finish(false)); }
  function finish(accepted: boolean) {
    dialog.current?.close();
    const resolve = pending.current;
    pending.current = null;
    setPrompt(null);
    resolve?.(accepted);
  }

  return <Context.Provider value={ask}>{children}
    {prompt && <dialog ref={dialog} className="club-confirm" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={e => { e.preventDefault(); cancel(); }}>
      <h2 id={titleId}>{prompt.action}</h2>
      <p id={descriptionId}>{prompt.message}</p>
      <div className="confirm-actions">
        <button type="button" className="secondary" autoFocus onClick={cancel}>Cancelar</button>
        <button type="button" className={prompt.destructive ? "danger" : "primary"} onClick={() => finish(true)}>{prompt.action}</button>
      </div>
    </dialog>}
  </Context.Provider>;
}
