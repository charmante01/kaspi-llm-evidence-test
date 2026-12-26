import { LABELS, UNKNOWN } from './data.mjs';

const ratio = (n, d) => d ? n / d : null;
const count = (rows, field) => rows.filter(r => r[field] === true).length;
const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);
const valid = r => r.status === 'COMPLETED';
const key = r => r.trial + '/' + r.case_id;

function breakdown(rows, field) {
  return Object.entries(Object.groupBy(rows, r => r[field])).map(([name, all]) => {
    const scored = all.filter(valid);
    const correct = count(scored, 'verdict_correct');
    return { name, attempted: all.length, scored: scored.length, correct, accuracy: ratio(correct, scored.length) };
  });
}

function paired(rows) {
  const index = new Map(rows.map(r => [key(r), r]));
  const pairs = [];
  for (const r of rows.filter(r => r.contrast === 'removal')) {
    const anchor = index.get(r.trial + '/' + r.anchor);
    const eligible = Boolean(anchor && valid(anchor) && valid(r));
    pairs.push({ trial: r.trial, full: r.anchor, reduced: r.case_id, eligible,
      full_verdict: anchor?.actual_verdict ?? null, reduced_verdict: r.actual_verdict,
      consistent: eligible ? anchor.verdict_correct && r.actual_verdict === UNKNOWN : null });
  }
  const eligible = pairs.filter(p => p.eligible).length;
  const consistent = count(pairs, 'consistent');
  return { planned: pairs.length, eligible, consistent, rate: ratio(consistent, eligible), pairs };
}

// Invariance alone rewards a constant predictor. Report joint correctness alongside it.
function matchedControls(rows) {
  const index = new Map(rows.map(r => [key(r), r]));
  return ['order', 'addition', 'value'].flatMap(contrast => {
    const planned = rows.filter(r => r.contrast === contrast);
    if (!planned.length) return [];
    const pairs = planned.map(r => [index.get(r.trial + '/' + r.anchor), r])
      .filter(([a, b]) => a && valid(a) && valid(b));
    const both = pairs.filter(([a, b]) => a.verdict_correct && b.verdict_correct).length;
    const switches = pairs.filter(([a, b]) => a.actual_verdict !== b.actual_verdict).length;
    const expected = pairs.filter(([a, b]) => a.expected_verdict !== b.expected_verdict).length;
    return [{ contrast, planned: planned.length, eligible: pairs.length, both_correct: both,
      joint_accuracy: ratio(both, pairs.length), observed_switches: switches, expected_switches: expected }];
  });
}

export function metrics(rows) {
  const scored = rows.filter(valid);
  const n = scored.length;
  const matrix = LABELS.map(gold => LABELS.map(pred =>
    scored.filter(r => r.expected_verdict === gold && r.actual_verdict === pred).length));
  const classes = LABELS.map((label, i) => {
    const tp = matrix[i][i];
    const support = matrix[i].reduce((a, b) => a + b, 0);
    const predicted = matrix.reduce((a, row) => a + row[i], 0);
    return { label, support, predicted, tp, precision: ratio(tp, predicted),
      recall: ratio(tp, support), f1: ratio(2 * tp, support + predicted) };
  });
  const macro = classes.some(c => c.f1 === null) ? null : sum(classes, 'f1') / classes.length;
  const unknown = scored.filter(r => r.expected_verdict === UNKNOWN);
  const unsupported = unknown.filter(r => r.actual_verdict !== UNKNOWN).length;
  const abstained = scored.filter(r => r.expected_verdict !== UNKNOWN && r.actual_verdict === UNKNOWN).length;
  const correct = count(scored, 'verdict_correct');
  const citations = sum(scored, 'citation_count'), grounded = sum(scored, 'correct_count');
  const required = sum(scored, 'required_count'), covered = sum(scored, 'covered_count');
  const statuses = Object.fromEntries(['COMPLETED', 'ERROR', 'INVALID_JSON', 'INVALID_SCHEMA']
    .map(s => [s, rows.filter(r => r.status === s).length]));
  return { attempted: rows.length, statuses, scored: n, coverage: ratio(n, rows.length),
    correct, accuracy: ratio(correct, n), macro_f1: macro, labels: LABELS, confusion_matrix: matrix, classes,
    unsupported, insufficient_cases: unknown.length, unsupported_conclusion_rate: ratio(unsupported, unknown.length),
    erroneous_abstentions: abstained, answerable_cases: n - unknown.length,
    erroneous_abstention_rate: ratio(abstained, n - unknown.length),
    citations, grounded, citation_correctness: ratio(grounded, citations),
    required, covered, citation_completeness: ratio(covered, required),
    fully_cited_cases: scored.filter(r => r.citations_correct && r.citations_complete).length,
    removal: paired(rows), matched_controls: matchedControls(rows), by_category: breakdown(rows, 'category'),
    by_provenance: breakdown(rows, 'provenance'), by_trial: breakdown(rows, 'trial') };
}

// Compare exactly one factor at a time, on the intersection of valid case/trial keys.
export function compare(a, b) {
  const left = a.manifest, right = b.manifest;
  const settings = ['backend', 'suite', 'dataset_sha256', 'protocol_sha256', 'engine_sha256',
    'backend_version', 'trials', 'case_ids', 'jobs', 'concurrent_prompts'];
  const differences = settings.filter(k => JSON.stringify(left[k]) !== JSON.stringify(right[k]));
  if (differences.length) return { compatible: false, reason: 'Different ' + differences.join(', ') };
  const prompt = left.variant !== right.variant;
  if (!left.actual_model || !right.actual_model) return { compatible: false, reason: 'Unknown model identity' };
  const model = left.actual_model !== right.actual_model;
  if (!model && left.model !== right.model)
    return { compatible: false, reason: 'Different aliases for the same recorded model' };
  if (prompt === model) return { compatible: false, reason: 'Expected exactly one changed factor' };
  if (prompt && left.variant === 'strict') return compare(b, a);
  const index = new Map(b.records.map(r => [key(r), r]));
  const shared = a.records.filter(r => valid(r) && valid(index.get(key(r)) ?? {}));
  const ids = shared.map(key);
  if (!ids.length) return { compatible: false, reason: 'No jointly valid predictions' };
  const other = ids.map(id => index.get(id));
  const first = metrics(shared), second = metrics(other);
  return { compatible: true, factor: prompt ? 'prompt' : 'model', paired: ids.length,
    planned: a.records.length, left: a.id, right: b.id, keys: ids,
    left_accuracy: first.accuracy, right_accuracy: second.accuracy,
    accuracy_delta: second.accuracy - first.accuracy,
    left_only_correct: shared.filter((r, i) => r.verdict_correct && !other[i].verdict_correct).length,
    right_only_correct: shared.filter((r, i) => !r.verdict_correct && other[i].verdict_correct).length };
}

export function comparisons(runs) {
  return runs.flatMap((a, i) => runs.slice(i + 1).map(b => ({ left: a.id, right: b.id, ...compare(a, b) })));
}
