import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseCSV } from './csv.mjs';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const LABELS = ['SUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'];
export const UNKNOWN = LABELS[2];
export const sha256 = text => createHash('sha256').update(text).digest('hex');
export const readText = async path => (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
export const readJSON = async path => JSON.parse(await readText(path));
export const sourceKeys = 'source_id document report_year page metric reporting_year value unit_as_printed source_url'.split(' ');
const caseKeys = ['case_id', 'claim', 'visible_source_ids', 'expected_verdict'];
const extraKeys = ['category', 'required', 'anchor', 'contrast', 'rationale'];
const original = {
  1: ['comparison', 'The two reports list unequal totals for the same reporting year.'],
  2: ['evidence_removal', 'The annual report total is missing.', '1', 'removal'],
  3: ['evidence_removal', 'The ESG report total is missing.', '1', 'removal'],
  4: ['comparison', 'The two disclosed values contradict equality.'],
  5: ['change_inference', 'Two figures for 2023 cannot establish a decline over time.'],
};

function check(condition, message) {
  if (!condition) throw new Error(message);
}
function populated(row, keys) {
  for (const k of keys) check(row[k]?.trim() && row[k] === row[k].trim(), 'Missing or padded ' + k);
}
function unique(rows, key) {
  check(rows.length && new Set(rows.map(r => r[key])).size === rows.length, 'Empty input or duplicate ' + key);
}
export function parseSources(text, synthetic = false) {
  const sources = parseCSV(text, sourceKeys);
  unique(sources, 'source_id');
  for (const row of sources) {
    populated(row, sourceKeys);
    check(/^[A-Z][A-Z0-9]*$/.test(row.source_id), 'Invalid source ID');
    for (const k of ['report_year', 'reporting_year', 'page', 'value']) {
      const valid = k === 'value' ? /^(0|[1-9]\d*)(\.\d+)?$/ : k === 'page' ? /^[1-9]\d*$/ : /^[1-9]\d{3}$/;
      check(valid.test(row[k]) && Number(row[k]) <= Number.MAX_SAFE_INTEGER, 'Invalid ' + k);
      row[k] = Number(row[k]);
    }
    if (synthetic) {
      check(/^Fictional North Mill /.test(row.document) && /^urn:synthetic:north-mill:[a-z]+:\d{4}$/.test(row.source_url),
        'Fictional controls must have synthetic identifiers');
    } else {
      const url = new URL(row.source_url);
      check(url.protocol === 'https:' && !url.username && !url.password && url.hash === '#page=' + row.page,
        'Invalid source URL or page anchor');
    }
  }
  return sources;
}

// H and J are value-only alternatives to G. Their internal keys must not cue the model.
const publicID = id => ['H', 'J'].includes(id) ? 'G' : id;
export function visibleRows(c, evidence) {
  return c.visible_source_ids.split('|').map(id => {
    const row = evidence.find(s => s.source_id === id);
    check(row, 'Unknown source ' + id);
    return { ...row, source_id: publicID(id) };
  });
}
function verifyContrast(c, a, evidence) {
  check(a && a !== c, 'Unknown or self anchor for ' + c.case_id);
  const x = visibleRows(a, evidence), y = visibleRows(c, evidence);
  const same = (u, v) => JSON.stringify(u) === JSON.stringify(v);
  const stable = c.expected_verdict === a.expected_verdict;
  const fail = 'Invalid contrast for ' + c.case_id;
  if (c.contrast === 'claim') return check(c.claim !== a.claim && same(x, y), fail);
  check(c.claim === a.claim, fail);
  switch (c.contrast) {
    case 'order':
      return check(x.length > 1 && stable && same([...x].reverse(), y), fail);
    case 'value': {
      const differences = x.filter((s, i) => s.value !== y[i]?.value).length;
      return check(c.provenance === 'synthetic' && differences === 1 &&
        same(x.map((s, i) => ({ ...s, value: y[i]?.value })), y), fail);
    }
    case 'removal':
      return check(x.length === y.length + 1 && x.some((_, i) => same(x.filter((s, j) => j !== i), y))
        && a.expected_verdict !== UNKNOWN && c.expected_verdict === UNKNOWN, fail);
    case 'addition':
      return check(stable && y.length === x.length + 1 && same(x, y.slice(0, -1)) &&
        same(a.required_ids, c.required_ids), fail);
    default: throw new Error(fail);
  }
}

export function parseCases(text, evidence, suite = 'original') {
  const extended = suite === 'extended';
  const cases = parseCSV(text, extended ? [...caseKeys, ...extraKeys] : caseKeys);
  unique(cases, 'case_id');
  for (const c of cases) {
    populated(c, caseKeys);
    check(/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(c.case_id) && LABELS.includes(c.expected_verdict), 'Invalid case ID or label');
    if (!extended) {
      check(Object.hasOwn(original, c.case_id), 'Unknown historical case');
      [c.category, c.rationale, c.anchor = '', c.contrast = ''] = original[c.case_id];
      c.required = c.visible_source_ids;
    }
    populated(c, ['category', 'rationale', 'required']);
    check(/^[a-z_]+$/.test(c.category) && Boolean(c.anchor) === Boolean(c.contrast), 'Invalid case metadata');
    const ids = c.visible_source_ids.split('|'), needed = c.required.split('|');
    const rows = visibleRows(c, evidence);
    unique(rows, 'source_id');
    check(new Set(needed).size === needed.length && needed.every(id => ids.includes(id)), 'Invalid required citations');
    c.required_ids = needed.map(publicID);
    const synthetic = rows.map(s => s.source_url.startsWith('urn:'));
    check(new Set(synthetic).size === 1, 'Mixed provenance');
    c.provenance = synthetic[0] ? 'synthetic' : 'transcribed';
    if (synthetic[0]) check(!/kaspi/i.test(c.claim), 'Synthetic attribution');
  }
  for (const c of cases) if (c.anchor) verifyContrast(c, cases.find(a => a.case_id === c.anchor), evidence);
  return cases;
}

export async function loadInputs(suite = 'original') {
  check(['original', 'extended'].includes(suite), 'Unknown suite');
  const extended = suite === 'extended';
  const [real, casesText, controls] = await Promise.all([
    readText(join(ROOT, 'evidence.csv')),
    readText(join(ROOT, extended ? 'data/extended.csv' : 'cases.csv')),
    extended ? readText(join(ROOT, 'data/controls.csv')) : '',
  ]);
  const evidence = [...parseSources(real), ...(extended ? parseSources(controls, true) : [])];
  unique(evidence, 'source_id');
  const cases = parseCases(casesText, evidence, suite);
  const hashes = { evidence_csv_sha256: sha256(real), cases_csv_sha256: sha256(casesText),
    ...(extended && { controls_csv_sha256: sha256(controls) }),
    dataset_sha256: sha256(JSON.stringify({ evidence, cases })) };
  return { suite, evidence, cases, hashes };
}
