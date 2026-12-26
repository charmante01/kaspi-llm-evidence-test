// Reject ambiguous quoting, duplicate headers and incomplete rows before scoring.
export function parseCSV(text, columns) {
  text = text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const rows = [];
  let field = '', row = [], quoted = false, closed = false;
  const finishField = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',' || c === '\n') {
      finishField();
      if (c === '\n') { rows.push(row); row = []; }
    } else if (closed || c === '\r' || (c === '"' && field)) {
      throw new Error('Malformed CSV near record ' + (rows.length + 1));
    } else if (c === '"') quoted = true;
    else field += c;
  }
  if (quoted) throw new Error('Unclosed CSV quote');
  if (field || closed || row.length) { finishField(); rows.push(row); }
  const headers = rows.shift();
  if (!headers || headers.some(h => !h.trim() || h !== h.trim()) ||
      new Set(headers).size !== headers.length) throw new Error('Invalid CSV headers');
  if (columns && JSON.stringify(headers) !== JSON.stringify(columns))
    throw new Error('Unexpected CSV columns: ' + headers.join(','));
  return rows.map((values, i) => {
    if (values.length !== headers.length || values.every(v => v === ''))
      throw new Error('Missing or extra CSV fields in record ' + (i + 2));
    return Object.fromEntries(headers.map((key, j) => [key, values[j]]));
  });
}

export function csv(rows, columns) {
  const quote = value => {
    const s = String(value ?? '');
    return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  return [columns.join(','), ...rows.map(r => columns.map(k => quote(r[k])).join(','))].join('\n') + '\n';
}
