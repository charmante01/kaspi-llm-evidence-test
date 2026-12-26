import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metrics, compare } from '../lib/metrics.mjs';
import { loadInputs, LABELS, visibleRows } from '../lib/data.mjs';
import { score } from '../lib/protocol.mjs';

const data = await loadInputs();
const [yes, no, unsure] = LABELS;
// Deliberately imperfect predictions for arithmetic tests only.
function fixture(id, verdict, trial = 1) {
  const c = data.cases[id - 1];
  const response = verdict ? { text: JSON.stringify({ verdict, reason: 'Test fixture', citations: [] }) } : {error:'failed'};
  return { trial, ...score(c, visibleRows(c,data.evidence), response) };
}
const rows = [fixture(1,yes), fixture(2,yes), fixture(3,unsure), fixture(4,unsure), fixture(5,no)];
test('confusion orientation, class support, accuracy, macro F1 and asymmetric risk rates', () => {
  const m = metrics(rows);
  assert.deepEqual(m.confusion_matrix,[[1,0,0],[0,0,1],[1,1,1]]);
  assert.equal(m.classes[0].precision,1/2);
  assert.equal(m.classes[0].recall,1);
  assert.equal(m.classes[2].recall,1/3);
  assert.equal(m.accuracy,2/5);
  assert.equal(m.macro_f1,(2/3 + 0 + 2/5)/3);
  assert.equal(m.unsupported_conclusion_rate,2/3);
  assert.equal(m.erroneous_abstention_rate,1/2);
  assert.equal(m.by_category.find(c => c.name === 'comparison').accuracy,1/2);
  assert.equal(m.citation_correctness,null);
  assert.equal(m.citation_completeness,0);
});
test('missing classes and empty denominators are explicit, failures never count as abstentions', () => {
  const m = metrics([fixture(1,yes), fixture(2,null), fixture(3,null)]);
  assert.equal(m.macro_f1,null);
  assert.equal(m.classes[1].precision,null);
  assert.equal(m.unsupported_conclusion_rate,null);
  assert.equal(m.removal.rate,null);
  assert.equal(m.coverage,1/3);
  assert.equal(m.accuracy,1);
  assert.equal(m.statuses.ERROR,2);
  const failed = metrics([fixture(1,null)]);
  assert.equal(failed.accuracy,null);
  assert.equal(failed.erroneous_abstention_rate,null);
  assert.equal(failed.citation_completeness,null);
});
test('pair consistency requires both correct within a single trial', () => {
  const m = metrics([...rows,fixture(1,no,2),fixture(2,unsure,2),fixture(3,unsure,3)]);
  assert.equal(m.removal.planned,4);
  assert.equal(m.removal.eligible,3);
  assert.equal(m.removal.consistent,1);
  assert.equal(m.removal.rate,1/3);
});
test('a constant prediction can be order-invariant while missing both answers or a value switch', async () => {
  const suite = await loadInputs('extended');
  const ids = ['R01','R02','S01','S02','S03'];
  const predictions = suite.cases.filter(c => ids.includes(c.case_id)).map(c => ({
    trial: 1, ...score(c,visibleRows(c,suite.evidence),{
      text: JSON.stringify({verdict:no,reason:'Constant test fixture',citations:[]}),
    }),
  }));
  const [order,value] = metrics(predictions).matched_controls;
  assert.deepEqual([order.observed_switches,order.joint_accuracy],[0,0]);
  assert.deepEqual([value.expected_switches,value.observed_switches,value.joint_accuracy],[1,0,0.5]);
});
test('comparison aligns shared valid predictions and rejects mixed factors or mismatched settings', () => {
  const manifest = {backend:'codex', model:'test', actual_model:'test', variant:'strict', trials:1, suite:'original',
    case_ids:['1','2','3','4','5'], protocol_sha256:'p',dataset_sha256:'d',engine_sha256:'e',backend_version:'v'};
  const strict = {id:'strict',manifest,records:rows};
  const baseline = {id:'baseline',manifest:{...manifest,variant:'baseline'},records:[
    fixture(5,null),fixture(3,unsure),fixture(2,no),fixture(1,no),fixture(4,unsure)]};
  const match = compare(strict,baseline);
  assert.equal(match.left,'baseline');
  assert.equal(match.paired,4);
  assert.equal(match.accuracy_delta,1/4);
  assert.equal(match.right_only_correct,1);
  for (const override of [{suite:'extended'}, {backend:'openai'}, {backend_version:'new'}, {trials:2},
    {dataset_sha256:'changed'}, {protocol_sha256:'changed'}, {engine_sha256:'changed'}, {case_ids:['1']},
    {actual_model:'other'}, {actual_model:null}, {model:'other'}, {variant:'strict'}]) {
    const other = {...baseline,manifest:{...baseline.manifest,...override}};
    assert.equal(compare(strict,other).compatible,false);
  }
  assert.equal(compare(strict,{...strict,manifest:{...manifest,model:'second',actual_model:'second'}}).factor,'model');
  assert.equal(compare(strict,{...strict,manifest:{...manifest,model:'same-version-alias'}}).compatible,false);
  assert.equal(compare(strict,{...baseline,records:[fixture(1,null)]}).compatible,false);
});
