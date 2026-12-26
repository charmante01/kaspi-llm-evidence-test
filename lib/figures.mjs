// Dependency-free SVG. All quantities derive from scored rows, including figure denominators.
const ink = '#163349', teal = '#08685e', slate = '#496173', faint = '#e8eff2', rust = '#a64a2c';
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const names = ['Supported', 'Contradicted', 'Insufficient'];
const pct = n => n === null ? 'n/a' : +(n * 100).toFixed(1) + '%';
const titleCase = s => s[0].toUpperCase() + s.slice(1).replaceAll('_', ' ');
function text(x, y, label, size = 16, weight = 400, color = ink, anchor = 'start') {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${escape(label)}</text>`;
}
function rect(x, y, w, h, color) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${color}"/>`;
}
function figure(title, description, height, elements) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 ${height}" width="780" height="${height}" role="img" aria-labelledby="title desc">
<title id="title">${escape(title)}</title>
<desc id="desc">${escape(description)}</desc>
<rect width="100%" height="100%" fill="#fff"/>
<g font-family="Arial, Helvetica, sans-serif">
${text(28, 35, title, 23, 700)}
${text(28, 61, description, 15, 400, slate)}
${elements.join('\n')}
</g>
</svg>\n`;
}

export function confusion(m) {
  const parts = [text(28, 101, 'Expected ↓', 15, 700, slate)];
  const max = Math.max(...m.confusion_matrix.flat(), 1);
  for (let i = 0; i < 3; i++) {
    parts.push(text(288 + 182 * i, 101, names[i], 16, 600, ink, 'middle'),
      text(28, 155 + 66 * i, names[i], 16, 600));
    m.confusion_matrix[i].forEach((n, j) => {
      const color = n ? (i !== j ? rust : n === max ? teal : '#417973') : faint;
      parts.push(rect(200 + j * 182, 117 + i * 66, 176, 60, color),
        text(288 + j * 182, 155 + i * 66, n, 22, 700, n ? '#fff' : slate, 'middle'));
    });
  }
  return figure('Verdict confusion matrix', `Predictions in columns  ·  Counts for ${m.scored} valid responses out of ${m.attempted} attempts`, 338, parts);
}

function bar(y, name, n, d, color = teal) {
  return [text(28, y, name, 16, 500), rect(260, y - 13, 315, 14, faint),
    d && n ? rect(260, y - 13, Number((315 * n / d).toFixed(2)), 14, color) : '',
    text(663, y, n + ' / ' + d, 16, 500, slate, 'end'),
    text(750, y, pct(d ? n / d : null), 16, 700, ink, 'end')];
}
export function categories(m) {
  const rows = m.by_category.flatMap((g, i) => bar(105 + 44 * i, titleCase(g.name), g.correct, g.scored));
  return figure('Accuracy by case category', 'Correct / valid responses  ·  Bar length shows accuracy on a 0–100% scale',
    104 + m.by_category.length * 44, rows);
}
export function removal(m, records) {
  const { pairs, consistent, eligible, planned } = m.removal;
  const parts = [];
  const rows = new Map(records.map(r => [r.trial + '/' + r.case_id, r]));
  const groups = new Map();
  for (const pair of pairs) {
    const id = pair.full + '-' + pair.reduced;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(pair);
  }
  let y = 105;
  if (!groups.size) parts.push(text(28, y, 'No removal pairs in this selection.', 16, 400, slate));
  for (const group of groups.values()) {
    const p = group[0];
    const row = rows.get(p.trial + '/' + p.reduced);
    const anchor = rows.get(p.trial + '/' + p.full);
    const sources = anchor?.visible_source_ids.split('|').join(' + ') ?? 'Missing';
    parts.push(text(28, y, `${p.full} → ${p.reduced}`, 17, 700),
      text(155, y, `${sources} → ${row.visible_source_ids}`, 16, 500, slate));
    if (group.length === 1) {
      const name = label => names[m.labels.indexOf(label)] ?? 'Unscored';
      parts.push(text(310, y, name(p.full_verdict) + ' → ' + name(p.reduced_verdict), 17, 500),
        text(750, y, !p.eligible ? 'n/a' : p.consistent ? 'Consistent' : 'Miss', 16, 700,
          !p.eligible ? slate : p.consistent ? teal : rust, 'end'));
    } else {
      const valid = group.filter(x => x.eligible).length;
      parts.push(text(310, y, group.filter(x => x.consistent).length + ' / ' + valid + ' eligible trials consistent', 16, 600));
    }
    parts.push(rect(28, y + 17, 722, 1, faint));
    y += 58;
  }
  return figure('Verdicts after removing one source',
    `${consistent} / ${eligible} eligible pairs consistent  ·  ${planned} planned  ·  Pairs can share a full case`, Math.max(150, y), parts);
}

export function comparison(row) {
  const d = row.paired;
  return figure('Baseline and strict prompt accuracy', `Matched valid case–trials  ·  ${d} of ${row.planned} eligible  ·  Same model and backend`, 198,
    [...bar(108, 'Baseline', Math.round(row.left_accuracy * d), d, slate),
      ...bar(156, 'Strict', Math.round(row.right_accuracy * d), d)]);
}
