import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { ROOT } from './lib/data.mjs';
import { conduct, createOutput, json, replay, saveRun, saveComparison, write } from './lib/experiment.mjs';

export { parseCSV } from './lib/csv.mjs';
export { loadInputs } from './lib/data.mjs';
export { STRICT_PROMPT, SCHEMA, buildPrompt, checkAnswer } from './lib/protocol.mjs';

export function parseArgs(argv) {
  const opts = { models: [], replay: [], prepare: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!/^--(model|case|suite|trials|variant|backend|out|prepare|replay|jobs)$/.test(flag))
      throw new Error('Unknown option ' + flag);
    const key = flag.slice(2);
    if (!['model', 'replay'].includes(key) && seen.has(key)) throw new Error('Duplicate ' + flag);
    seen.add(key);
    if (key === 'prepare') { opts.prepare = true; continue; }
    const value = argv[++i];
    if (!value?.trim() || value.startsWith('--')) throw new Error('Missing value for ' + flag);
    if (key === 'model') opts.models.push(value);
    else if (key === 'replay') opts.replay.push(resolve(ROOT, value));
    else opts[key] = value;
  }
  const stamp = new Date().toISOString().replaceAll(':', '-');
  if (opts.replay.length) {
    if ([...seen].some(k => !['out', 'replay'].includes(k))) throw new Error('Replay accepts only --out and --replay');
    opts.out = resolve(ROOT, opts.out ?? 'runs/' + stamp + '-replay');
    return opts;
  }
  opts.suite ??= 'original';
  opts.backend ??= 'openai';
  opts.variant ??= 'strict';
  opts.trials ??= '1';
  if (!['openai', 'codex'].includes(opts.backend) || !['strict', 'baseline', 'both'].includes(opts.variant) ||
      !['original', 'extended'].includes(opts.suite)) throw new Error('Invalid backend, variant or suite');
  if (!/^[1-9]\d*$/.test(opts.trials) || !Number.isSafeInteger(Number(opts.trials))) throw new Error('Invalid trial count');
  opts.trials = Number(opts.trials);
  opts.jobs ??= '1';
  if (!/^[1-8]$/.test(opts.jobs)) throw new Error('Use 1 to 8 jobs per prompt');
  opts.jobs = Number(opts.jobs);
  if (opts.models.some(m => !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(m)) || new Set(opts.models).size !== opts.models.length)
    throw new Error('Invalid or duplicate model');
  if (!opts.models.length) {
    if (!opts.prepare) throw new Error('Provide --model or use --prepare or --replay');
    opts.models.push(null);
  }
  opts.variants = opts.variant === 'both' ? ['baseline', 'strict'] : [opts.variant];
  opts.out = resolve(ROOT, opts.out ?? (opts.prepare ? 'prepared/' + opts.variant : 'results/' + stamp + '-' + opts.variant));
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let runs;
  if (opts.replay.length) {
    runs = await replay(opts.replay);
    await createOutput(opts.out);
    for (const [i, run] of runs.entries()) {
      const dir = runs.length === 1 ? opts.out : join(opts.out, 'run-' + (i + 1));
      if (dir !== opts.out) await mkdir(dir);
      await saveRun(dir, run);
      await write(dir, 'replay.json', json({ mode: 'offline rescoring', source: run.manifest }));
    }
    if (runs.length > 1) await saveComparison(opts.out, runs);
  } else {
    if (!opts.prepare && opts.backend === 'openai' && !process.env.OPENAI_API_KEY)
      throw new Error('Missing OPENAI_API_KEY. Use --prepare for a dry run.');
    runs = await conduct(opts);
  }
  if (!opts.prepare) {
    for (const { id, metrics: m } of runs) {
      console.log(`${id}: ${m.correct}/${m.scored} correct, ${m.attempted} attempted`);
      if (m.scored !== m.attempted) process.exitCode = 1;
    }
  }
  console.log((opts.prepare ? 'Prepared prompts: ' : 'Results: ') + opts.out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
