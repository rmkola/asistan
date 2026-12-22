"use client";

export type Cell = string | number;

export interface ExportTable {
  title: string;
  filename: string;
  headers: string[];
  rows: Cell[][];
  summary?: Array<[string, string]>;
}

export async function exportExcel(tables: ExportTable[]): Promise<void> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  for (const table of tables) {
    const aoa: Cell[][] = [];
    aoa.push([table.title]);
    if (table.summary?.length) {
      for (const [k, v] of table.summary) aoa.push([k, v]);
      aoa.push([]);
    }
    aoa.push(table.headers);
    for (const row of table.rows) aoa.push(row);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = table.headers.map((h, i) => ({
      wch: Math.min(40, Math.max(h.length + 2, ...table.rows.map((r) => String(r[i] ?? "").length + 2))),
    }));
    XLSX.utils.book_append_sheet(wb, ws, table.filename.slice(0, 28));
  }
  XLSX.writeFile(wb, "asistan-raporu.xlsx");
}

export async function exportPdf(tables: ExportTable[]): Promise<void> {
  const [{ default: jsPDF }, autoTableModule] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const autoTable = (autoTableModule as unknown as { default: (doc: unknown, opts: Record<string, unknown>) => void }).default;
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  let cursor = 40;
  for (const table of tables) {
    doc.setFontSize(13);
    doc.text(table.title, 40, cursor);
    cursor += 16;
    if (table.summary?.length) {
      doc.setFontSize(9);
      for (const [k, v] of table.summary) {
        doc.text(`${k}: ${v}`, 40, cursor);
        cursor += 12;
      }
    }
    autoTable(doc, {
      startY: cursor + 4,
      head: [table.headers],
      body: table.rows.map((r) => r.map((c) => String(c))),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [15, 118, 110] },
      margin: { left: 40, right: 40 },
    });
    const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cursor + 100;
    cursor = finalY + 40;
    if (cursor > 760) {
      doc.addPage();
      cursor = 40;
    }
  }
  doc.save("asistan-raporu.pdf");
}
