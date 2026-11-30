import { normalizeMarkdownText, parseMarkdownTableBlocks } from "./markdownTableBlocks";

function _plain(cell: string): string {
  return normalizeMarkdownText(cell).replace(/\*\*/g, "").trim();
}

function _wrap(ctx: CanvasRenderingContext2D, value: string, width: number): string[] {
  const lines: string[] = [];
  const words = new Intl.Segmenter("th", { granularity: "word" });
  const graphemes = new Intl.Segmenter("th", { granularity: "grapheme" });
  for (const paragraph of _plain(value).split("\n")) {
    let line = "";
    for (const { segment } of words.segment(paragraph)) {
      if (ctx.measureText(line + segment).width <= width) { line += segment; continue; }
      if (line.trim()) lines.push(line.trim());
      line = "";
      for (const glyph of graphemes.segment(segment)) {
        if (ctx.measureText(line + glyph.segment).width > width && line) {
          lines.push(line.trim());
          line = "";
        }
        line += glyph.segment;
      }
    }
    lines.push(line.trim());
  }
  return lines.length ? lines : [""];
}

export async function renderTablePng(markdown: string): Promise<File> {
  const table = parseMarkdownTableBlocks(markdown).find((block) => block.kind === "table");
  if (!table || table.kind !== "table") throw new Error("ไม่พบตารางที่สร้างภาพได้");
  await document.fonts?.ready;
  const columns = table.headers.length;
  const width = Math.min(1600, Math.max(880, 1200 + (columns - 3) * 160));
  const margin = 32;
  const contentWidth = width - margin * 2;
  const firstWidth = columns > 1 ? Math.round(contentWidth * 0.27) : contentWidth;
  const widths = columns > 1 ? [firstWidth, ...Array(columns - 1).fill((contentWidth - firstWidth) / (columns - 1))] : [contentWidth];
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) throw new Error("เบราว์เซอร์สร้างภาพตารางไม่ได้");
  const font = '22px "Noto Sans Thai", "Leelawadee UI", Thonburi, Tahoma, sans-serif';
  measure.font = font;
  const rows = [table.headers, ...table.rows].map((row) => row.map((cell, index) => _wrap(measure, cell, widths[index] - 36)));
  const lineHeight = 34;
  const heights = rows.map((row) => Math.max(62, Math.max(...row.map((cell) => cell.length)) * lineHeight + 28));
  const height = margin * 2 + heights.reduce((sum, row) => sum + row, 0);
  if (height > 4000) throw new Error("ตารางยาวเกินขนาดภาพที่รองรับ");
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("เบราว์เซอร์สร้างภาพตารางไม่ได้");
  ctx.scale(2, 2);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.font = font;
  ctx.textBaseline = "top";
  let y = margin;
  rows.forEach((row, rowIndex) => {
    ctx.fillStyle = rowIndex === 0 ? "#e8f0fa" : rowIndex % 2 ? "#ffffff" : "#f7f9fc";
    ctx.fillRect(margin, y, contentWidth, heights[rowIndex]);
    let x = margin;
    row.forEach((cell, columnIndex) => {
      ctx.fillStyle = rowIndex === 0 ? "#16365a" : "#1c2938";
      ctx.font = `${rowIndex === 0 ? "600 " : ""}${font}`;
      cell.forEach((line, lineIndex) => ctx.fillText(line, x + 18, y + 14 + lineIndex * lineHeight, widths[columnIndex] - 36));
      x += widths[columnIndex];
      ctx.strokeStyle = "#d9e3ee";
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + heights[rowIndex]); ctx.stroke();
    });
    y += heights[rowIndex];
    ctx.strokeStyle = "#d9e3ee";
    ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(margin + contentWidth, y); ctx.stroke();
  });
  ctx.strokeStyle = "#d9e3ee";
  ctx.strokeRect(margin, margin, contentWidth, height - margin * 2);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob || blob.size > 10 * 1024 * 1024) throw new Error("ภาพตารางใหญ่เกิน 10 MB");
  return new File([blob], "comparison-table.png", { type: "image/png" });
}
