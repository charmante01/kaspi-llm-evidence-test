import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readdir } from 'node:fs/promises';
import { ROOT, readText } from './lib/data.mjs';
import { replay, protectArchive, json, write, saveComparison } from './lib/experiment.mjs';
import { comparisons } from './lib/metrics.mjs';
import { csv } from './lib/csv.mjs';
import { confusion, categories, removal, comparison } from './lib/figures.mjs';

const published = [
  { source: join(ROOT, 'results/codex-strict'), out: join(ROOT, 'reports') },
  { source: join(ROOT, 'results/extended'), out: join(ROOT, 'reports/extended') },
];

// Only the fixed source/output mappings above can update published reports in place.
export async function generate(runs, out) {
  protectArchive(out);
  if (published.some(report => relative(report.out, out) === ''))
    throw new Error('Choose a different --out for custom reports');
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length) throw new Error('Choose an empty report directory');
  await render(runs, out);
}

async function render(runs, out) {
  const template = await readText(join(ROOT, 'lib/explorer.html'));
  const view = runs.map(({ id, records, metrics, manifest }) => ({ id, suite: manifest.suite, metrics, records }));
  const payload = JSON.stringify(view).replaceAll('<', '\\u003c');
  await write(out, 'index.html', template.replace('__DATA__', () => payload));
  const summary = runs.map(({ id, manifest, metrics, source_manifest_sha256, retry }) => ({
    id, suite: manifest.suite, variant: manifest.variant, model: manifest.model,
    actual_model: manifest.actual_model, backend: manifest.backend, trials: manifest.trials,
    dataset_sha256: manifest.dataset_sha256, source_manifest_sha256, retry, metrics,
  }));
  await write(out, 'metrics.json', json(summary));
  const flat = summary.map(s => ({ ...s, ...s.metrics, removal_consistency: s.metrics.removal.rate,
    ...s.metrics.statuses, ...s.metrics.requests }));
  const columns = ['id', 'suite', 'attempted', 'scored', 'ERROR', 'INVALID_JSON', 'INVALID_SCHEMA', 'coverage',
    'correct', 'accuracy', 'macro_f1', 'unsupported_conclusion_rate', 'erroneous_abstention_rate',
    'citation_correctness', 'citation_completeness', 'removal_consistency'];
  if (runs.some(run => run.retry)) columns.push('initial_errors', 'retried', 'retry_errors', 'total');
  await write(out, 'metrics.csv', csv(flat, columns));
  for (const [i, { metrics: m, records }] of runs.entries()) {
    const prefix = runs.length > 1 ? 'run-' + (i + 1) + '-' : '';
    await write(out, prefix + 'confusion.svg', confusion(m));
    await write(out, prefix + 'categories.svg', categories(m));
    await write(out, prefix + 'removal.svg', removal(m, records));
  }
  if (runs.length > 1) {
    await saveComparison(out, runs);
    for (const [i, row] of comparisons(runs).entries()) {
      if (row.compatible && row.factor === 'prompt')
        await write(out, 'comparison-' + (i + 1) + '.svg', comparison(row));
    }
  }
}

function summarize(runs, out) {
  for (const { id, metrics: m } of runs) console.log(id, m.correct + '/' + m.scored, 'correct');
  console.log('Offline report:', join(out, 'index.html'));
}

async function main(args) {
  if (!args.length) {
    for (const { source, out } of published) {
      const runs = await replay([source]);
      await mkdir(out, { recursive: true });
      await render(runs, out);
      summarize(runs, out);
    }
    return;
  }
  const [flag, dir, ...inputs] = args;
  if (flag !== '--out' || !dir || args.slice(1).some(a => a.startsWith('--')))
    throw new Error('Usage: node report.mjs [--out DIR [RUN ...]]');
  const out = resolve(ROOT, dir);
  const paths = inputs.length ? inputs.map(p => resolve(ROOT, p)) : [published[0].source];
  const runs = await replay(paths);
  await generate(runs, out);
  summarize(runs, out);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
