"use client";

import { useEffect, useState } from "react";
import type { SummaryImageData } from "../lib/summary-image";
import { canvasBlob, downloadFile } from "../lib/share";

async function prepareImage(data: SummaryImageData, name: string) {
  const { renderSummaryImage } = await import("../lib/summary-image");
  const canvas = await renderSummaryImage(data);
  const file = new File([await canvasBlob(canvas, "image/png")], `${name}.png`, { type: "image/png" });
  return { canvas, file };
}

export default function SummaryActions({ data, text, href, onCopy, notify, onShareLink, onTransfers }: {
  data: SummaryImageData;
  text: string;
  href?: string;
  onCopy: (value: string, success: string) => void;
  notify: (message: string, tone?: "success" | "warning" | "error" | "info") => void;
  onShareLink?: () => void;
  onTransfers?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [exportState, setExportState] = useState<{ key: string; image?: Awaited<ReturnType<typeof prepareImage>> }>();
  const snapshot = JSON.stringify(data);
  const key = `${retry}:${snapshot}`;
  const prepared = exportState?.key === key ? exportState?.image : undefined;
  const failed = exportState?.key === key && !prepared;
  const filename = (data.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "partida") + "-resultados";

  // Prepare the file before the tap so Web Share receives the original user activation.
  useEffect(() => {
    let current = true;
    prepareImage(JSON.parse(snapshot), filename).then(result => {
      if (current) setExportState({ key, image: result });
    }).catch(() => { if (current) setExportState({ key }); });
    return () => { current = false; };
  }, [snapshot, filename, key]);

  const absoluteUrl = () => href ? new URL(href, window.location.origin).href : undefined;

  async function shareImage() {
    const file = prepared?.file;
    if (!file || busy) return;
    const files = [file];
    setBusy(true);
    try {
      if (navigator.share && navigator.canShare?.({ files })) {
        await navigator.share({ files, title: data.name, url: absoluteUrl() });
        return;
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
    } finally { setBusy(false); }
    downloadFile(file, file.name);
    notify("Imagen descargada. Podés adjuntarla al compartir.");
  }

  async function downloadPdf() {
    const canvas = prepared?.canvas;
    if (!canvas || busy) return;
    setBusy(true);
    try {
      const { renderSummaryPdf } = await import("../lib/summary-pdf");
      const pdf = await renderSummaryPdf(canvas);
      downloadFile(pdf, `${filename}.pdf`);
    } catch {
      notify("No se pudo generar el PDF. Volvé a intentarlo.", "error");
    } finally { setBusy(false); }
  }

  return <div className="summary-export">
    <div className="summary-actions">
      <button type="button" className="primary summary-share" disabled={(!prepared && !failed) || busy} onClick={failed ? () => setRetry(value => value + 1) : shareImage}>
        {failed ? "Reintentar imagen" : prepared ? "Compartir imagen" : "Preparando imagen…"}
      </button>
      <button type="button" className="secondary" onClick={() => onCopy([text, absoluteUrl()].filter(Boolean).join("\n\n"), "Resumen copiado")}>Copiar texto</button>
      <button type="button" className="secondary" disabled={!prepared || busy} onClick={downloadPdf}>Descargar PDF</button>
    </div>
    {(onShareLink || onTransfers) && <div className="summary-links">
      {onShareLink && <button type="button" className="ghost" onClick={onShareLink}>Compartir enlace</button>}
      {onTransfers && <button type="button" className="ghost" onClick={onTransfers}>Transferencias</button>}
    </div>}
  </div>;
}
