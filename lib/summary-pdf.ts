import { canvasBlob } from "./share";

// Use the rendered summary as a single portrait page so the PDF and image
// share the same layout, units, avatars and complete ranking.
export async function renderSummaryPdf(canvas: HTMLCanvasElement): Promise<Blob> {
  const jpeg = await canvasBlob(canvas, "image/jpeg", 0.93);
  const ratio = canvas.height / canvas.width;
  const width = Math.min(595, 14400 / ratio);
  const height = width * ratio;
  const content = `q ${width} 0 0 ${height} 0 0 cm /Summary Do Q\n`;
  const parts: BlobPart[] = [];
  const offsets: number[] = [];
  let size = 0;

  function append(part: string | Blob) {
    parts.push(part);
    // Strings below contain only ASCII, so their length is their UTF-8 byte count.
    size += typeof part === "string" ? part.length : part.size;
  }
  function object(body: string, stream?: Blob) {
    offsets.push(size);
    append(`${offsets.length} 0 obj\n${body}\n`);
    if (stream) {
      append("stream\n");
      append(stream);
      append("\nendstream\n");
    }
    append("endobj\n");
  }

  append("%PDF-1.4\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Summary 4 0 R >> >> /Contents 5 0 R >>`);
  object(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>`, jpeg);
  object(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  const xref = size;
  append(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) append(`${String(offset).padStart(10, "0")} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
