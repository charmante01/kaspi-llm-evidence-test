import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, loadInputs, readJSON, readText, sha256 } from '../lib/data.mjs';
import { replay } from '../lib/experiment.mjs';
import { generate } from '../report.mjs';

const archive = join(ROOT, 'results/extended');
const reports = join(ROOT, 'reports');

test('custom runs cannot replace either published report', async () => {
  for (const out of [reports, join(reports, 'extended')]) {
    await assert.rejects(generate([], out), /different --out/);
  }
});

test('both archived prompts cover all 42 cases in each trial and reproduce the published report', async t => {
  const runs = await replay([archive]);
  const ids = (await loadInputs('extended')).cases.map(c => c.case_id);
  assert.equal(ids.length, 42);
  assert.deepEqual(runs.map(r => r.manifest.variant), ['baseline', 'strict']);
  const expected = [1, 2, 3].flatMap(trial => ids.map(id => trial + '/' + id));
  for (const { manifest, records, metrics } of runs) {
    assert.equal(manifest.suite, 'extended');
    assert.equal(manifest.trials, 3);
    assert.deepEqual(records.map(r => r.trial + '/' + r.case_id), expected);
    assert.deepEqual(metrics, await readJSON(join(archive, 'model-1-' + manifest.variant, 'metrics.json')));
  }
  const dir = await mkdtemp(join(tmpdir(), 'extended-report-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await generate(runs, dir);
  const [comparison] = await readJSON(join(dir, 'comparisons.json'));
  assert.equal(comparison.factor, 'prompt');
  assert.deepEqual(comparison.keys, expected.filter((_, i) =>
    runs.every(run => run.records[i].status === 'COMPLETED')));
  const files = (await readdir(dir)).sort();
  const published = join(reports, 'extended');
  assert.ok(files.includes('comparison-1.svg'));
  assert.deepEqual(files, (await readdir(published)).sort());
  for (const file of files) {
    const actual = await readText(join(dir, file));
    assert.equal(sha256(actual), sha256(await readText(join(published, file))), file);
    assert.doesNotMatch(actual, /thread_id|__DATA__|NaN|undefined%/);
  }
});
