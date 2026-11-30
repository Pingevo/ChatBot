export type MarkdownBlock =
  | { kind: "text"; text: string }
  | { kind: "table"; raw: string; headers: string[]; rows: string[][] };

export function normalizeMarkdownText(text: string): string {
  return text.replace(/&#(?:x20|32);|&nbsp;/gi, " ").replace(/\\?(?:<br\s*\/?>|&lt;br\s*\/?&gt;)/gi, "\n");
}

function _cells(line: string): string[] {
  const cells = line.trim().split("|").map((cell) => cell.trim());
  if (cells[0] === "") cells.shift();
  if (cells[cells.length - 1] === "") cells.pop();
  return cells;
}

export function parseMarkdownTableBlocks(text: string): MarkdownBlock[] {
  const lines = text.split("\n");
  const blocks: MarkdownBlock[] = [];
  let start = 0;
  let i = 0;
  while (i + 1 < lines.length) {
    const headers = _cells(lines[i]);
    const separators = _cells(lines[i + 1]);
    const table = lines[i].includes("|") && lines[i + 1].includes("|")
      && headers.length > 0 && headers.length === separators.length
      && separators.every((cell) => {
        const divider = cell.replace(/^:/, "").replace(/:$/, "");
        return divider.length >= 3 && [...divider].every((char) => char === "-");
      });
    if (!table) { i += 1; continue; }
    const before = lines.slice(start, i).join("\n");
    if (before.trim()) blocks.push({ kind: "text", text: before });
    const begin = i;
    i += 2;
    const rows: string[][] = [];
    while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
      const cells = _cells(lines[i]);
      rows.push(headers.map((_, index) => cells[index] ?? ""));
      i += 1;
    }
    blocks.push({ kind: "table", raw: lines.slice(begin, i).join("\n"), headers, rows });
    start = i;
  }
  const after = lines.slice(start).join("\n");
  if (after.trim()) blocks.push({ kind: "text", text: after });
  return blocks;
}

export function isMarkdownTableOnly(text: string): boolean {
  const blocks = parseMarkdownTableBlocks(text);
  return blocks.length === 1 && blocks[0].kind === "table";
}
