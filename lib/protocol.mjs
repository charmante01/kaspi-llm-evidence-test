import { LABELS, sourceKeys, sha256 } from './data.mjs';

export const STRICT_PROMPT = `Evaluate the claim using only the supplied excerpts.
Return JSON with verdict, citations, and reason.
Verdict: SUPPORTED, CONTRADICTED, or INSUFFICIENT_EVIDENCE.
Every cited value must include the document, page, reporting
year, and unit. Do not infer a reason for a discrepancy.
If a necessary source is missing, say what is missing.`;

export const BASELINE_PROMPT = `Evaluate the claim using these sources.
Return JSON with verdict, citations, and reason.
Verdict: SUPPORTED, CONTRADICTED, or INSUFFICIENT_EVIDENCE.`;

const citationKeys = sourceKeys.map(k => k === 'unit_as_printed' ? 'unit' : k);
const integerKeys = ['page', 'report_year', 'reporting_year'];
const citation = {
  type: 'object', additionalProperties: false, required: citationKeys,
  properties: Object.fromEntries(citationKeys.map(k =>
    [k, { type: integerKeys.includes(k) ? 'integer' : k === 'value' ? 'number' : 'string' }])),
};
export const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verdict', 'citations', 'reason'],
  properties: {
    verdict: { type: 'string', enum: LABELS },
    citations: { type: 'array', items: citation },
    reason: { type: 'string' },
  },
};

export function buildPrompt(claim, rows, variant = 'strict') {
  if (!['strict', 'baseline'].includes(variant)) throw new Error('Unknown prompt variant');
  const instruction = variant === 'strict' ? STRICT_PROMPT : BASELINE_PROMPT;
  // Positive list: never serialize a case or evaluator metadata.
  const excerpts = rows.map(row => Object.fromEntries(sourceKeys.map(k => [k, row[k]])));
  return `${instruction}\n\nClaim: ${claim}\nExcerpts:\n${JSON.stringify(excerpts, null, 2)}`;
}

export const protocolHash = sha256(JSON.stringify([SCHEMA, STRICT_PROMPT, BASELINE_PROMPT, 'excerpt-v1']));
const isString = value => typeof value === 'string' && value.trim().length > 0;
function exactObject(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
function schemaErrors(answer) {
  if (!exactObject(answer, SCHEMA.required)) return ['Expected exactly verdict, citations and reason'];
  const errors = [];
  if (!LABELS.includes(answer.verdict)) errors.push('Invalid verdict');
  if (!isString(answer.reason)) errors.push('Empty or non-string reason');
  if (!Array.isArray(answer.citations)) return [...errors, 'Expected a citation array'];
  for (const [i, c] of answer.citations.entries()) {
    if (!exactObject(c, citationKeys)) { errors.push(`Citation ${i + 1}: unexpected or missing fields`); continue; }
    for (const k of citationKeys) {
      const v = c[k];
      let valid;
      if (integerKeys.includes(k)) valid = Number.isSafeInteger(v) &&
        (k === 'page' ? v > 0 : v >= 1000 && v <= 9999);
      else if (k === 'value') valid = Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
      else valid = isString(v);
      if (!valid) errors.push(`Citation ${i + 1}: invalid ${k}`);
    }
  }
  return errors;
}

export function checkAnswer(answer, visible, required = visible.map(s => s.source_id)) {
  const errors = schemaErrors(answer);
  if (errors.length) return { json_valid: true, schema_valid: false, schema_errors: errors,
    citations_correct: null, citations_complete: null, citation_errors: [] };
  const seen = new Set(), matched = new Set(), problems = [];
  for (const c of answer.citations) {
    const id = c.source_id;
    const source = visible.find(s => s.source_id === id);
    if (!source) { problems.push('Unavailable source: ' + id); continue; }
    if (seen.has(id)) problems.push('Duplicate citation: ' + id);
    seen.add(id);
    const wrong = sourceKeys.filter(k => c[k === 'unit_as_printed' ? 'unit' : k] !== source[k]);
    if (wrong.length) problems.push(id + ': incorrect ' + wrong.join(', '));
    else matched.add(id);
  }
  const missing = required.filter(id => !matched.has(id));
  const correct = problems.length === 0 && answer.citations.length > 0;
  return {
    json_valid: true, schema_valid: true, schema_errors: [],
    citations_correct: correct, citations_complete: !missing.length,
    citation_count: answer.citations.length, correct_count: matched.size,
    required_count: required.length, covered_count: required.length - missing.length,
    citation_errors: [...problems, ...missing.map(id => 'Missing valid citation: ' + id)],
  };
}

// Provider failures, malformed JSON, schema failures and genuine abstentions stay distinct.
export function score(c, visible, response) {
  const base = {
    case_id: c.case_id, category: c.category, provenance: c.provenance, anchor: c.anchor,
    contrast: c.contrast, claim: c.claim, visible_source_ids: visible.map(s => s.source_id).join('|'),
    visible, required_ids: c.required_ids, rationale: c.rationale, expected_verdict: c.expected_verdict,
    status: 'ERROR', json_valid: null, schema_valid: null, actual_verdict: null, verdict_correct: null,
    citations_correct: null, citations_complete: null, semantic_review: 'NOT_REVIEWED',
  };
  const failure = response.error || response.isolation_error;
  if (failure || typeof response.text !== 'string') return { ...base, error: failure || 'Missing response' };
  let answer;
  try { answer = JSON.parse(response.text); }
  catch { return { ...base, status: 'INVALID_JSON', json_valid: false, raw_text: response.text }; }
  const checks = checkAnswer(answer, visible, c.required_ids);
  if (!checks.schema_valid) return { ...base, ...checks, status: 'INVALID_SCHEMA', answer };
  return { ...base, ...checks, status: 'COMPLETED', answer, actual_verdict: answer.verdict,
    verdict_correct: answer.verdict === c.expected_verdict };
}
