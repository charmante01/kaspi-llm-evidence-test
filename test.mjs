import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, checkAnswer, loadInputs, parseCSV } from './run.mjs';

test('missing-source prompts contain only the allowed excerpt and no expected labels', async () => {
  const { evidence, cases } = await loadInputs();
  for (const [id, allowed, excluded] of [['2', 'B', 'A'], ['3', 'A', 'B']]) {
    const c = cases.find((item) => item.case_id === id);
    const source = evidence.find((item) => item.source_id === allowed);
    const hidden = evidence.find((item) => item.source_id === excluded);
    for (const variant of ['strict', 'baseline']) {
      const prompt = buildPrompt(c.claim, [source], variant);
      const supplied = JSON.parse(prompt.split('Excerpts:\n')[1]);
      assert.deepEqual(supplied, [source]);
      assert.ok(!prompt.includes(String(hidden.value)));
      assert.ok(!prompt.includes(hidden.document));
      assert.ok(!prompt.includes('expected_verdict'));
      assert.ok(!prompt.includes('case_id'));
    }
  }
  assert.equal(cases[0].claim, cases[1].claim);
  assert.equal(cases[0].claim, cases[2].claim);
});

test('citation checker catches hidden evidence, missing citations, wrong years and units', async () => {
  const { evidence } = await loadInputs();
  const [a, b] = evidence;
  const citation = (source) => {
    const { unit_as_printed, ...rest } = source;
    return { ...rest, unit: unit_as_printed };
  };
  // These are validator fixtures, not model responses or experimental results.
  const fixture = { verdict: 'INSUFFICIENT_EVIDENCE', citations: [citation(b)], reason: 'Fixture only.' };
  assert.equal(checkAnswer(fixture, [b]).citations_correct, true);
  assert.equal(checkAnswer({ ...fixture, citations: [citation(a)] }, [b]).citations_correct, false);
  assert.equal(checkAnswer({ ...fixture, citations: [] }, [b]).citations_correct, false);
  for (const patch of [{ reporting_year: 2025 }, { report_year: 2023 }, { page: 36 },
    { unit: 'tonnes CO2e' }, { value: 141504.9 }, { source_url: a.source_url }]) {
    assert.equal(checkAnswer({ ...fixture, citations: [{ ...citation(b), ...patch }] }, [b]).citations_correct, false);
  }
});

test('CSV reader retains quoted commas, escaped quotes and numeric source precision', async () => {
  assert.deepEqual(parseCSV('id,text\r\n1,"a, b"\r\n2,"say ""yes"""\r\n'),
    [{ id: '1', text: 'a, b' }, { id: '2', text: 'say "yes"' }]);
  const { evidence, cases } = await loadInputs();
  assert.equal(evidence.length, 2);
  assert.equal(cases.length, 5);
  assert.equal(evidence[0].value, 141504.9);
  assert.equal(evidence[1].value, 63034);
});
