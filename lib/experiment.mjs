import { mkdir, writeFile, rename } from 'node:fs/promises';
import { join, resolve, dirname, relative, isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { ROOT, readText, readJSON, sha256, loadInputs, visibleRows } from './data.mjs';
import { buildPrompt, protocolHash, SCHEMA, score } from './protocol.mjs';
import { metrics, comparisons } from './metrics.mjs';
import { csv } from './csv.mjs';
import { providers, parseCodex } from './providers.mjs';

const archive = join(ROOT, 'results/codex-strict');
const fields = ['case_id', 'trial', 'category', 'provenance', 'expected_verdict', 'actual_verdict',
  'verdict_correct', 'json_valid', 'schema_valid', 'citations_correct', 'citations_complete',
  'status', 'semantic_review', 'error'];
export const json = obj => JSON.stringify(obj, null, 2) + '\n';
export async function write(dir, name, content) {
  const target = join(dir, name);
  await writeFile(target + '.tmp', content, { flag: 'wx' });
  await rename(target + '.tmp', target);
}
export function protectArchive(dir) {
  const rel = relative(archive, resolve(dir));
  if (!isAbsolute(rel) && !/^\.\.([\\/]|$)/.test(rel)) throw new Error('Historical archive is read-only');
}
export async function createOutput(dir) {
  protectArchive(dir);
  await mkdir(dirname(dir), { recursive: true });
  await mkdir(dir);
}
async function engineHash() {
  const files = ['run.mjs', ...['csv', 'data', 'protocol', 'providers', 'metrics', 'experiment'].map(s => 'lib/' + s + '.mjs')];
  return sha256(JSON.stringify(await Promise.all(files.map(f => readText(join(ROOT, f))))));
}
function* tasks(data, manifest) {
  const index = new Map(data.cases.map(c => [c.case_id, c]));
  for (let trial = 1; trial <= manifest.trials; trial++) {
    for (const id of manifest.case_ids) {
      const c = index.get(id);
      if (!c) throw new Error('Unknown case ' + id);
      const visible = visibleRows(c, data.evidence);
      const prompt = buildPrompt(c.claim, visible, manifest.variant);
      const stem = (manifest.trials === 1 ? '' : 'trial-' + trial + '.') + 'case-' + id;
      yield { c, trial, visible, prompt, stem, hash: sha256(prompt) };
    }
  }
}
function evaluate(task, response) {
  return { trial: task.trial, prompt_sha256: task.hash, ...score(task.c, task.visible, response) };
}
function runResult(manifest, records) {
  const label = manifest.actual_model && manifest.actual_model !== manifest.model
    ? manifest.model + ' (' + manifest.actual_model + ')' : manifest.model;
  return { id: [manifest.backend, label, manifest.variant].join(' / '),
    manifest, records, metrics: metrics(records) };
}

export async function saveRun(dir, run, { compact = false } = {}) {
  if (!compact) await write(dir, 'results.json', json(run.records));
  await write(dir, 'results.csv', csv(run.records, run.retry ? [...fields, 'initial_error'] : fields));
  await write(dir, 'metrics.json', json(run.metrics));
}
export async function saveComparison(dir, runs) {
  const rows = comparisons(runs);
  await write(dir, 'comparisons.json', json(rows));
  await write(dir, 'comparisons.csv', csv(rows, ['left', 'right', 'compatible', 'reason', 'factor', 'planned',
    'paired', 'left_accuracy', 'right_accuracy', 'accuracy_delta', 'left_only_correct', 'right_only_correct']));
}

async function runCondition(dir, manifest, data, request) {
  await write(dir, 'response.schema.json', json(SCHEMA));
  await write(dir, 'manifest.json', json(manifest));
  const queue = [...tasks(data, manifest)];
  const records = [];
  async function execute(task) {
    const { prompt, stem } = task;
    await write(dir, stem + '.prompt.txt', prompt + '\n');
    const entry = { prompt_sha256: task.hash };
    manifest.files[stem] = entry;
    if (manifest.prepared_only) return;
    let response;
    try {
      response = await request(prompt, manifest.model);
    } catch (error) {
      // Do not persist provider exceptions containing user data or credentials.
      const safe = /^(HTTP \d{3}|Missing OPENAI_API_KEY|No assistant output|Incomplete provider response|Cannot start Codex CLI|CLI (failed or timed out|input failed|configuration|usage limit|authentication|model unavailable)|Unexpected CLI event or tool use|Expected a single completed CLI answer)$/;
      response = { error: safe.test(error.message) ? error.message : 'Provider request failed' };
    }
    if (!response.error && !response.actual_model) response.error = 'Missing model identity';
    if (!response.error && manifest.actual_model && response.actual_model !== manifest.actual_model)
      response.error = 'Model identity changed during run';
    if (!response.error) manifest.actual_model = response.actual_model;
    const raw = json(response);
    entry.raw_sha256 = sha256(raw);
    await write(dir, stem + '.raw.json', raw);
    const row = evaluate(task, response);
    if (row.schema_valid) await write(dir, stem + '.answer.json', json(row.answer));
    if (request === providers[manifest.backend])
      console.log(manifest.variant, stem, row.status, row.actual_verdict ?? row.error ?? '');
    return row;
  }
  // Bound simultaneous requests. Persist each block in case order, independent of completion order.
  for (let offset = 0; offset < queue.length;) {
    const size = offset === 0 ? 1 : manifest.jobs;
    const block = await Promise.all(queue.slice(offset, offset + size).map(execute));
    offset += block.length;
    if (manifest.prepared_only) continue;
    records.push(...block);
    await write(dir, 'manifest.json', json(manifest));
    if (manifest.jobs > 1 && records.every(r => r.status === 'ERROR'))
      throw new Error('Initial request failed: ' + records[0].error);
  }
  const run = runResult(manifest, records);
  if (!manifest.prepared_only) await saveRun(dir, run);
  manifest.finished_at = new Date().toISOString();
  manifest.completed = run.metrics.scored;
  manifest.errors = run.metrics.statuses.ERROR;
  await write(dir, 'manifest.json', json(manifest));
  return run;
}

export async function conduct(options, request = providers[options.backend]) {
  const { suite, out, backend, models, variants, trials, prepare } = options;
  const data = await loadInputs(suite);
  const ids = data.cases.map(c => c.case_id).filter(id => !options.case || id === options.case);
  if (!ids.length) throw new Error('Unknown case ID');
  const version = prepare ? null : backend === 'codex'
    ? execFileSync(process.env.CODEX_BINARY || 'codex', ['--version'], { encoding: 'utf8', windowsHide: true }).trim()
    : 'responses/v1';
  const engine = await engineHash();
  await createOutput(out);
  const runs = [], dirs = [], batch = models.length * variants.length > 1;
  for (const [i, model] of models.entries()) {
    const pending = [];
    for (const variant of variants) {
      const name = `model-${i + 1}-${variant}`;
      const dir = batch ? join(out, name) : out;
      if (batch) { await mkdir(dir); dirs.push(name); }
      const manifest = { format: 2, suite, backend, backend_version: version, model, actual_model: null,
        jobs: options.jobs ?? 1, concurrent_prompts: options.jobs > 1 && variants.length > 1,
        variant, trials, case_ids: ids, prepared_only: prepare, started_at: new Date().toISOString(),
        node_version: process.version, ...data.hashes, protocol_sha256: protocolHash, engine_sha256: engine,
        schema_sha256: sha256(json(SCHEMA)), files: {} };
      if (options.jobs > 1) pending.push(runCondition(dir, manifest, data, request));
      else runs.push(await runCondition(dir, manifest, data, request));
    }
    runs.push(...await Promise.all(pending));
  }
  if (batch) {
    await write(out, 'batch.json', json({ directories: dirs }));
    if (!prepare) await saveComparison(out, runs);
  }
  return runs;
}

function verify(condition, context) {
  if (!condition) throw new Error('Replay integrity check failed: ' + context);
}
export const retryable = record => record.status === 'ERROR' &&
  /^CLI (failed or timed out|authentication|usage limit|input failed)$/.test(record.error);

// A second request is eligible only when the first one had no model output.
// Both transport logs remain auditable, even if a retry also failed.
async function withRetries(dir, run, data) {
  const meta = await readJSON(join(dir, 'retry.json'));
  const text = await readText(join(dir, 'retry.jsonl'));
  const m = run.manifest;
  verify(meta.source_manifest_sha256 === run.source_manifest_sha256 && meta.backend_version === m.backend_version &&
    m.backend === 'codex' && meta.transcript_sha256 === sha256(text), 'retry provenance');
  const retry = text.trimEnd() ? text.trimEnd().split('\n').map(line => JSON.parse(line)) : [];
  verify(meta.planned === run.records.filter(retryable).length && retry.length <= meta.planned, 'retry count');
  const queue = [...tasks(data, m)];
  let i = 0;
  const resolved = run.records.map((row, index) => {
    if (!retryable(row) || i === retry.length) return row;
    const task = queue[index], item = retry[i++];
    verify(item.stem === task.stem && item.prompt_sha256 === task.hash, 'retry slot or prompt');
    verify(item.response.error || item.response.actual_model === m.actual_model, 'retry model');
    return { ...evaluate(task, item.response), initial_error: row.error };
  });
  const result = runResult(m, resolved);
  result.metrics.requests = { initial: run.records.length, initial_errors: run.metrics.statuses.ERROR,
    retried: retry.length, retry_errors: retry.filter(r => r.response.error).length,
    total: run.records.length + retry.length };
  return { ...result, source_manifest_sha256: run.source_manifest_sha256, retry: meta };
}

async function replayOne(dir, compact = false, retries = false) {
  const manifestText = await readText(join(dir, 'manifest.json'));
  const m = JSON.parse(manifestText);
  verify(m.finished_at && m.prepared_only === false, 'incomplete or prepared-only run');
  const legacy = m.format === undefined;
  verify(legacy || m.format === 2, 'unknown run format');
  const data = await loadInputs(legacy ? 'original' : m.suite);
  const saved = legacy ? await readJSON(join(dir, 'results.json')) : [];
  if (legacy) {
    Object.assign(m, { suite: 'original', trials: 1, case_ids: saved.map(r => r.case_id),
      engine_sha256: 'legacy', backend_version: m.codex_cli_version ?? 'legacy',
      dataset_sha256: data.hashes.dataset_sha256, protocol_sha256: protocolHash });
  }
  verify(m.backend === 'openai' || m.backend === 'codex', 'backend');
  verify(typeof m.model === 'string' && m.model && m.protocol_sha256 === protocolHash && m.engine_sha256, 'protocol or model');
  for (const [key, value] of Object.entries(data.hashes)) verify(m[key] === value, key);
  verify(Array.isArray(m.case_ids) && m.case_ids.length && new Set(m.case_ids).size === m.case_ids.length &&
    Number.isSafeInteger(m.trials) && m.trials > 0, 'case/trial index');
  const schema = await readText(join(dir, 'response.schema.json'));
  verify(isDeepStrictEqual(JSON.parse(schema), SCHEMA) && (legacy || sha256(schema) === m.schema_sha256), 'schema');
  if (!legacy) verify(Object.keys(m.files).length === m.trials * m.case_ids.length, 'file count');
  let transcript;
  if (compact) {
    verify(!legacy, 'compact replay requires a versioned run');
    const lines = (await readText(join(dir, 'transcript.jsonl'))).trimEnd().split('\n');
    verify(lines.length === Object.keys(m.files).length, 'transcript length');
    transcript = lines.map(line => JSON.parse(line));
  }
  const records = [];
  for (const task of tasks(data, m)) {
    const { stem, prompt, hash, c } = task;
    const previous = saved.find(r => r.case_id === c.case_id);
    const entry = legacy ? previous : m.files[stem];
    const item = transcript?.[records.length];
    if (compact) verify(item?.stem === stem, stem + ' transcript order');
    const input = compact ? item.prompt : await readText(join(dir, stem + '.prompt.txt'));
    verify(entry?.prompt_sha256 === hash && input === prompt + '\n', stem + ' prompt');
    let response;
    if (legacy && previous.status === 'ERROR') response = { error: previous.error || 'Archived request failed' };
    else {
      const raw = compact ? json(item.response) : await readText(join(dir, stem + '.raw.json'));
      if (!legacy) verify(sha256(raw) === entry.raw_sha256, stem + ' raw hash');
      response = JSON.parse(raw);
      verify(response.error || (m.actual_model && response.actual_model === m.actual_model), stem + ' model');
      if (legacy && m.backend === 'codex') {
        const eventLog = response.events.map(e => JSON.stringify(e)).join('\n');
        verify(parseCodex(eventLog, m.model).text === response.text, stem + ' events');
      }
    }
    const record = evaluate(task, response);
    if (legacy && previous.status === 'COMPLETED') {
      const answer = await readJSON(join(dir, stem + '.answer.json'));
      verify(isDeepStrictEqual(answer, record.answer) && isDeepStrictEqual(previous.answer, record.answer)
        && previous.expected_verdict === c.expected_verdict && previous.actual_verdict === record.actual_verdict,
        stem + ' archived answer or verdict');
      record.semantic_review = previous.semantic_review ?? 'NOT_REVIEWED';
    }
    records.push(record);
  }
  verify(m.completed === records.filter(r => r.status === 'COMPLETED').length &&
    m.errors === records.filter(r => r.status === 'ERROR').length, 'record counts');
  const run = { ...runResult(m, records), source_manifest_sha256: sha256(manifestText) };
  return retries ? withRetries(dir, run, data) : run;
}

export async function replay(dirs) {
  const runs = [];
  for (const dir of dirs) {
    let batch;
    try { batch = await readJSON(join(dir, 'batch.json')); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (!batch) runs.push(await replayOne(dir));
    else {
      verify(Array.isArray(batch.directories) && batch.directories.length > 0, 'empty batch');
      verify(!batch.storage || batch.storage === 'jsonl-v1', 'unknown storage format');
      for (const part of batch.directories) {
        verify(/^model-\d+-(strict|baseline)$/.test(part), 'batch directory');
        runs.push(await replayOne(join(dir, part), batch.storage === 'jsonl-v1', batch.retries));
      }
    }
  }
  for (const [i, run] of runs.entries()) run.id = (i + 1) + ' · ' + run.id;
  return runs;
}
