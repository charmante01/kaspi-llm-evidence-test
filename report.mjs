import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readdir } from 'node:fs/promises';
import { ROOT, readText } from './lib/data.mjs';
import { replay, protectArchive, json, write, saveComparison } from './lib/experiment.mjs';
import { comparisons } from './lib/metrics.mjs';
import { csv } from './lib/csv.mjs';
import { confusion, categories, removal, comparison } from './lib/figures.mjs';

export async function generate(runs, out) {
  protectArchive(out);
  await mkdir(out, { recursive: true });
  const existing = await readdir(out);
  const historical = out === resolve(ROOT, 'reports');
  if (existing.length && !historical) throw new Error('Choose an empty report directory');
  if (historical && (runs.length !== 1 || runs[0].manifest.engine_sha256 !== 'legacy' ||
      runs[0].manifest.variant !== 'strict')) throw new Error('Use --out for additional reports');
  const template = await readText(join(ROOT, 'lib/explorer.html'));
  const view = runs.map(({ id, records, metrics, manifest }) => ({ id, suite: manifest.suite, metrics, records }));
  const payload = JSON.stringify(view).replaceAll('<', '\\u003c');
  await write(out, 'index.html', template.replace('__DATA__', () => payload));
  const summary = runs.map(({ id, manifest, metrics, source_manifest_sha256 }) => ({
    id, suite: manifest.suite, variant: manifest.variant, model: manifest.model,
    actual_model: manifest.actual_model, backend: manifest.backend, trials: manifest.trials,
    dataset_sha256: manifest.dataset_sha256, source_manifest_sha256, metrics,
  }));
  await write(out, 'metrics.json', json(summary));
  const flat = summary.map(s => ({ ...s, ...s.metrics, removal_consistency: s.metrics.removal.rate, ...s.metrics.statuses }));
  const columns = ['id', 'suite', 'attempted', 'scored', 'ERROR', 'INVALID_JSON', 'INVALID_SCHEMA', 'coverage',
    'correct', 'accuracy', 'macro_f1', 'unsupported_conclusion_rate', 'erroneous_abstention_rate',
    'citation_correctness', 'citation_completeness', 'removal_consistency'];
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

async function main(args) {
  let out = resolve(ROOT, 'reports');
  if (args[0] === '--out') {
    if (!args[1]) throw new Error('Specify an output directory');
    out = resolve(ROOT, args[1]);
    args = args.slice(2);
  }
  if (args.some(a => a.startsWith('--'))) throw new Error('Usage: node report.mjs [--out DIR] [RUN ...]');
  if (args.length && out === resolve(ROOT, 'reports')) throw new Error('Use --out for custom runs');
  const paths = args.length ? args.map(p => resolve(ROOT, p)) : [join(ROOT, 'results/codex-strict')];
  const runs = await replay(paths);
  await generate(runs, out);
  for (const { id, metrics: m } of runs) console.log(id, m.correct + '/' + m.scored, 'correct');
  console.log('Offline report:', join(out, 'index.html'));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
