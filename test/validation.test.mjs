import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseCSV, csv } from '../lib/csv.mjs';
import { ROOT, readText, parseCases, parseSources, loadInputs, visibleRows, LABELS } from '../lib/data.mjs';
import { score, buildPrompt, checkAnswer, SCHEMA } from '../lib/protocol.mjs';
import { apiBody, parseCodex } from '../lib/providers.mjs';
import { parseArgs } from '../run.mjs';

const original = await loadInputs();
const extended = await loadInputs('extended');
const caseCSV = await readText(join(ROOT, 'cases.csv'));
const evidenceCSV = await readText(join(ROOT, 'evidence.csv'));
const extendedCSV = await readText(join(ROOT, 'data/extended.csv'));
const [a, b] = original.evidence;
const cite = ({ unit_as_printed, ...s }) => ({ ...s, unit: unit_as_printed });
const answer = { verdict: LABELS[0], citations: [cite(a), cite(b)], reason: 'Validator fixture.' };

test('CSV accepts multiline fields, escaped quotes, BOM and CRLF', () => {
  const rows = [{ id: '1', text: 'first line\n"quoted", second line' }, { id: '2', text: '' }];
  assert.deepEqual(parseCSV('\uFEFF' + csv(rows, ['id', 'text']).replaceAll('\n', '\r\n')), rows);
});
test('CSV rejects duplicate, blank or padded headers, ragged rows and bad quotes', () => {
  for (const s of ['', 'x,x\n1,2', 'x, \n1,2', ' x\n1', 'x\n\n', 'x\n1,2', 'x,y\n1',
    'x\n"unclosed', 'x\n"quoted"tail', 'x\nun"quoted', 'x\n1\r2']) assert.throws(() => parseCSV(s));
});
test('source table rejects padded, missing, nondecimal and unsafe quantities or bad provenance', () => {
  for (const v of ['', ' ', ' 1', '-1', 'NaN', '0xFF', 'Infinity', '9e300', '1.2.3', '9007199254740992'])
    assert.throws(() => parseSources(evidenceCSV.replace('141504.9', v)));
  for (const [old, replacement] of [['page,metric','metric,page'], [',36,',',1.5,'], [',36,',',0,'],
    [',2023,',',23,'], ['#page=36','#page=32'], ['https:', 'file:'], ['B,Kaspi', 'A,Kaspi']])
    assert.throws(() => parseSources(evidenceCSV.replace(old,replacement)));
  assert.throws(() => parseSources(evidenceCSV, true));
  assert.equal(parseSources(evidenceCSV.replace('141504.9', '0'))[0].value, 0);
});
test('dataset rejects label, visibility, identifier and contrast errors', () => {
  for (const [before, after] of [['A|B,','A|A,'], ['A|B,','Z,'], ['A|B,','A|,'], ['SUPPORTED','TRUE'],
    ['1,The', '../x,The'], ['2,The', '1,The'], [',The two reports list different Scope 1 and 2 totals for 2023.,', ',,']])
    assert.throws(() => parseCases(caseCSV.replace(before, after), original.evidence));
  for (const [before, after] of [['B|A,SUPPORTED,source_order','A|B,SUPPORTED,source_order'],
    ['removal,A,R01','removal,B,R01'], ['F|H,SUPPORTED', 'F|G,SUPPORTED'],
    ['R01,order','R03,order'], ['S01,removal','S04,removal'], ["North Mill's", "Kaspi.kz's"]])
    assert.throws(() => parseCases(extendedCSV.replace(before,after), extended.evidence,'extended'));
});
test('extended labels are exactly balanced conditional on row count and provenance', () => {
  assert.equal(extended.cases.length, 42);
  for (const provenance of ['synthetic','transcribed']) for (const n of [1,2]) {
    const group = extended.cases.filter(c => c.provenance === provenance && c.visible_source_ids.split('|').length === n);
    assert.deepEqual(LABELS.map(l => group.filter(c => c.expected_verdict === l).length), Array(3).fill(n === 1 ? 3 : 4));
  }
  assert.equal(extended.cases.filter(c => c.contrast === 'removal').length, 6);
  assert.equal(new Set(extended.cases.map(c => c.category)).size, 11);
});
test('all prompts and API bodies contain only whitelisted excerpts, claim and common instructions', () => {
  for (const suite of [original, extended]) for (const c of suite.cases) for (const variant of ['baseline','strict']) {
    const rows = visibleRows(c, suite.evidence);
    const prompt = buildPrompt(c.claim, rows.map(s => ({...s, rationale:'HIDDEN', case_id:c.case_id,
      expected_verdict:c.expected_verdict, unrelated:'HIDDEN'})), variant);
    assert.deepEqual(JSON.parse(prompt.split('Excerpts:\n')[1]), rows);
    assert.ok(prompt.includes('\nClaim: ' + c.claim + '\n'));
    assert.doesNotMatch(prompt, /HIDDEN|case_id|expected_verdict|rationale|anchor|contrast|category|required_ids/);
    assert.ok(!prompt.includes(c.rationale));
    const body = apiBody(prompt, 'example');
    assert.deepEqual(body.input, [{role:'user',content:prompt}]);
    assert.deepEqual(Object.keys(body).sort(), ['input','model','store','text']);
    assert.equal(body.store, false);
    assert.deepEqual(body.text.format.schema, SCHEMA);
  }
});
test('counterfactuals differ by exactly one value and expose identical document metadata', () => {
  const select = c => visibleRows(c, extended.evidence);
  for (const c of extended.cases.filter(c => c.contrast === 'value')) {
    const full = extended.cases.find(a => a.case_id === c.anchor);
    const p = buildPrompt(c.claim, select(c)), q = buildPrompt(full.claim, select(full));
    assert.notEqual(p, q);
    assert.equal(p.replace(/"value": [0-9.]+/g, ''), q.replace(/"value": [0-9.]+/g, ''));
  }
});
test('separate network errors, JSON parse failures, schema errors and wrong verdicts', () => {
  const evaluate = r => score(original.cases[0], original.evidence, r);
  for (const [r,status,j,s] of [[{error:'timeout'}, 'ERROR', null,null],
    [{text:'{bad'},'INVALID_JSON',false,null], [{text:'null'},'INVALID_SCHEMA',true,false],
    [{text:'[]'},'INVALID_SCHEMA',true,false], [{text:'{}'},'INVALID_SCHEMA',true,false]]) {
    const row = evaluate(r);
    assert.deepEqual([row.status,row.json_valid,row.schema_valid,row.actual_verdict,row.verdict_correct], [status,j,s,null,null]);
  }
  const row = evaluate({text:JSON.stringify({...answer,verdict:LABELS[1]})});
  assert.equal(row.verdict_correct, false);
  assert.equal(row.citations_correct, true);
  assert.equal(row.semantic_review,'NOT_REVIEWED');
});
test('schema rejects malformed nested citations and unknown fields, including overflow', () => {
  const bad = [null, [], 'A', { ...cite(a), extra: 1 }, { ...cite(a), page: '36' }, { ...cite(a), page: 0 },
    { ...cite(a), page: 36.5 }, { ...cite(a), reporting_year: 0 }, { ...cite(a), document: {} },
    { ...cite(a), source_url:'  ' }, { ...cite(a), value:NaN }, { ...cite(a), value:Infinity },
    { ...cite(a), value:null }, { ...cite(a), metric:undefined }, { ...cite(a), value:'141504.9' }];
  for (const malformed of [{...answer,extra:0},{...answer,verdict:'YES'},{...answer,reason:' '},
    {...answer,citations:{}}, ...bad.map(c => ({...answer,citations:[c]}))])
    assert.equal(checkAnswer(malformed,[a]).schema_valid, false);
  assert.equal(score(original.cases[0],[a,b],{text:JSON.stringify(answer).replace('141504.9','1e900')}).status,'INVALID_SCHEMA');
});
test('citation validity and required-source coverage have independent denominators', () => {
  const check = (citations, required) => checkAnswer({...answer,citations},[a,b],required);
  assert.equal(check([cite(a)]).citations_correct,true);
  assert.equal(check([cite(a)]).citations_complete,false);
  assert.equal(check([cite(a)],['A']).citations_complete,true);
  const duplicate = check([cite(a),cite(a),cite(b)]);
  assert.equal(duplicate.citations_correct,false);
  assert.equal(duplicate.citations_complete,true);
  assert.equal(duplicate.correct_count,2);
  assert.equal(check([]).covered_count,0);
  assert.equal(check([{...cite(a),source_id:'Z'}]).correct_count,0);
  assert.equal(check([{...cite(a),value:b.value}]).correct_count,0);
});
test('CLI isolation rejects partial turns, tool attempts and malformed events', () => {
  for (const log of ['bad JSON','{}','{"type":"turn.completed"}','{"type":"turn.failed"}',
    '{"type":"item.started","item":{"type":"command_execution"}}']) assert.throws(()=>parseCodex(log,'example'));
});
test('CLI rejects ambiguous combinations and preserves original flags', () => {
  for (const args of [[],['--model'],['--prepare','--trials','0'],['--model','x','--trials','1.5'],
    ['--prepare','--variant','bogus'],['--model','a','--model','a'],['--replay','x','--model','y'],
    ['--prepare','--case','2','--case','3'],['--live']]) assert.throws(()=>parseArgs(args));
  const opts = parseArgs(['--backend','codex','--model','m','--case','2','--variant','baseline','--out','output']);
  assert.deepEqual([opts.case,opts.suite,opts.trials,opts.variants],['2','original',1,['baseline']]);
});
