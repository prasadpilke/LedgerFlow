type Cell = string | number | null | undefined;

/** Quotes what needs it, and keeps a spreadsheet from running a name that starts like a formula. */
function csvCell(value: Cell): string {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Saves CSV text as a file. The mark at the start makes Excel show ₹ and Indian names correctly. */
export function saveCsvText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName.replace(/[^a-z0-9]+/gi, '-')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Saves rows as a CSV file. */
export function saveCsv(fileName: string, rows: Cell[][]): void {
  saveCsvText(fileName, rows.map((row) => row.map(csvCell).join(',')).join('\r\n'));
}

/** The rows of pasted text: cells copied from a spreadsheet (tabs) or the text of a CSV file. */
export function readTable(text: string): string[][] {
  const split = text.includes('\t') ? '\t' : ',';
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === split || c === '\n') {
      rows[rows.length - 1].push(cell.trim());
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  rows[rows.length - 1].push(cell.trim());
  return rows.filter((row) => row.some(Boolean));
}
