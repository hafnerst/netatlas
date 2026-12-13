/**
 * TEMPORARY (PDF-EXPORT, removed at integration): a stand-in for bugfix's
 * `pdfDocument` (model/pdf-*.ts) with the agreed signature, so the menu,
 * the design report and the cable plan can be wired and tested before the
 * writer is merged. It writes a valid one-page PDF that holds only the
 * document's title. Lead points the imports at the real writer and deletes
 * this file.
 */
import { DocSpec } from './doc-tree';
import { VectorPicture } from './vector-picture';

export function pdfDocument(spec: DocSpec, opts: { pictures?: ReadonlyMap<string, VectorPicture>; fingerprint?: string } = {}): Uint8Array {
  void opts;
  const title = spec.title.replace(/[^ -~]/g, '?').replace(/[\\()]/g, '\\$&');
  const stream = `BT /F1 14 Tf 56 780 Td (${title}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.7\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}
