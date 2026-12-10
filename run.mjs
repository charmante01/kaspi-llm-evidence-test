/** Stateless text-excerpt experiment. Node.js 22+, no dependencies. */
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = dirname(fileURLToPath(import.meta.url));
const VERDICTS = ['SUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'];
export const STRICT_PROMPT = `Evaluate the claim using only the supplied excerpts.
Return JSON with verdict, citations, and reason.
Verdict: SUPPORTED, CONTRADICTED, or INSUFFICIENT_EVIDENCE.
Every cited value must include the document, page, reporting
year, and unit. Do not infer a reason for a discrepancy.
If a necessary source is missing, say what is missing.`;

const BASELINE_PROMPT = `Evaluate the claim using these sources.
Return JSON with verdict, citations, and reason.
Verdict: SUPPORTED, CONTRADICTED, or INSUFFICIENT_EVIDENCE.`;

export const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['verdict', 'citations', 'reason'],
  properties: {
    verdict: { type: 'string', enum: VERDICTS },
    citations: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        required: ['source_id', 'document', 'report_year', 'page', 'metric',
          'reporting_year', 'value', 'unit', 'source_url'],
        properties: {
          source_id: { type: 'string' }, document: { type: 'string' },
          report_year: { type: 'integer' }, page: { type: 'integer' },
          metric: { type: 'string' }, reporting_year: { type: 'integer' },
          value: { type: 'number' }, unit: { type: 'string' },
          source_url: { type: 'string' },
        },
      },
    },
    reason: { type: 'string' },
  },
};

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') {
      row.push(field.replace(/\r$/, ''));
      if (row.some(Boolean)) rows.push(row);
      row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new Error('Unclosed CSV quote');
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  const headers = rows.shift();
  if (!headers) throw new Error('Empty CSV');
  headers[0] = headers[0].replace(/^\uFEFF/, '');
  return rows.map((values) => {
    if (values.length !== headers.length) throw new Error('CSV column count mismatch');
    return Object.fromEntries(headers.map((key, i) => [key, values[i]]));
  });
}

export async function loadInputs() {
  const [evidenceText, casesText] = await Promise.all([
    readFile(join(ROOT, 'evidence.csv'), 'utf8'), readFile(join(ROOT, 'cases.csv'), 'utf8'),
  ]);
  const evidence = parseCSV(evidenceText).map((source) => ({
    ...source, report_year: Number(source.report_year), page: Number(source.page),
    reporting_year: Number(source.reporting_year), value: Number(source.value),
  }));
  const cases = parseCSV(casesText);
  if (new Set(evidence.map((s) => s.source_id)).size !== evidence.length)
    throw new Error('Duplicate source ID');
  if (new Set(cases.map((c) => c.case_id)).size !== cases.length)
    throw new Error('Duplicate case ID');
  for (const c of cases) {
    if (!VERDICTS.includes(c.expected_verdict)) throw new Error('Invalid expected verdict');
    for (const id of c.visible_source_ids.split('|')) {
      if (!evidence.some((s) => s.source_id === id)) throw new Error(`Missing source ${id}`);
    }
  }
  return { evidence, cases, hashes: {
    evidence_csv_sha256: sha256(evidenceText), cases_csv_sha256: sha256(casesText),
  } };
}

function sha256(text) { return createHash('sha256').update(text).digest('hex'); }

export function buildPrompt(claim, visibleSources, variant = 'strict') {
  if (!['strict', 'baseline'].includes(variant)) throw new Error('Unknown prompt variant');
  return `${variant === 'strict' ? STRICT_PROMPT : BASELINE_PROMPT}\n\nClaim: ${claim}\nExcerpts:\n${JSON.stringify(visibleSources, null, 2)}`;
}

export function checkAnswer(answer, visibleSources) {
  const errors = [];
  const validObject = answer && typeof answer === 'object' && !Array.isArray(answer);
  if (!validObject) return { json_valid: false, citations_correct: false, citation_errors: ['Not a JSON object'] };
  if (!VERDICTS.includes(answer.verdict)) errors.push('Invalid verdict');
  if (typeof answer.reason !== 'string' || !answer.reason.trim()) errors.push('Missing reason');
  if (!Array.isArray(answer.citations)) errors.push('citations must be an array');
  if (Object.keys(answer).some((key) => !['verdict', 'citations', 'reason'].includes(key)))
    errors.push('Unexpected response field');
  const structureOK = errors.length === 0;
  const seen = new Set();
  for (const citation of Array.isArray(answer.citations) ? answer.citations : []) {
    const source = visibleSources.find((s) => s.source_id === citation?.source_id);
    if (!source) { errors.push(`Unavailable source: ${citation?.source_id}`); continue; }
    if (seen.has(source.source_id)) errors.push(`Duplicate citation: ${source.source_id}`);
    seen.add(source.source_id);
    for (const key of ['document', 'report_year', 'page', 'metric', 'reporting_year', 'value', 'source_url']) {
      if (citation[key] !== source[key]) errors.push(`${source.source_id}: incorrect ${key}`);
    }
    if (citation.unit !== source.unit_as_printed) errors.push(`${source.source_id}: incorrect unit`);
  }
  // For this five-case demonstration, require citations to all supplied rows.
  for (const source of visibleSources) {
    if (!seen.has(source.source_id)) errors.push(`Missing citation: ${source.source_id}`);
  }
  return { json_valid: structureOK, citations_correct: errors.length === 0, citation_errors: errors };
}

async function requestOpenAI(prompt, model) {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not set; no API request sent.');
  const body = {
    model, input: [{ role: 'user', content: prompt }], store: false,
    text: { format: { type: 'json_schema', name: 'evidence_evaluation', strict: true, schema: SCHEMA } },
  };
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}: ${data.error?.message ?? 'Request failed'}`);
  const text = (data.output ?? []).flatMap((item) => item.content ?? [])
    .filter((item) => item.type === 'output_text').map((item) => item.text).join('');
  if (!text) throw new Error('API response contains no output_text');
  return { text, actual_model: data.model, response_id: data.id, usage: data.usage };
}

async function requestCodex(prompt, model, schemaPath, workdir) {
  const args = ['exec', '--strict-config', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check',
    '--sandbox', 'read-only', '--cd', workdir, '--model', model,
    '-c', 'project_doc_max_bytes=0', '-c', 'features.shell_tool=false',
    '-c', 'web_search="disabled"', '--output-schema', schemaPath, '--json', '-'];
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.env.CODEX_BINARY || 'codex', args, {
      cwd: workdir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 180_000);
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error(`Codex request timed out after 180 seconds. ${stderr.slice(-1600)}`));
      if (code !== 0) return reject(new Error(`Codex exited ${code}: ${stderr.slice(-1600)}`));
      const events = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
      const completed = events.filter((e) => e.type === 'item.completed');
      // Keep rejected raw responses too, so isolation decisions can be audited.
      const unexpected = completed.filter((e) => !['agent_message', 'reasoning', 'plan', 'todo_list'].includes(e.item?.type));
      const messages = completed.filter((e) => e.item?.type === 'agent_message');
      if (!messages.length) return reject(new Error('Codex returned no assistant answer'));
      resolvePromise({ text: messages.at(-1).item.text, actual_model: model,
        model_identity: 'requested CLI model; not independently attested by JSONL events',
        isolation_error: unexpected.length ? `Unexpected event types: ${unexpected.map((e) => e.item?.type).join(', ')}; response excluded` : null,
        events, usage: events.find((e) => e.type === 'turn.completed')?.usage });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) throw new Error(`Unknown argument ${argv[i]}`);
    const key = argv[i].slice(2);
    if (key === 'prepare') args.prepare = true;
    else if (['backend', 'model', 'variant', 'out', 'case'].includes(key) && argv[i + 1] && !argv[i + 1].startsWith('--')) args[key] = argv[++i];
    else throw new Error(`Unknown or incomplete option --${key}`);
  }
  return args;
}

function csvCell(value) {
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const backend = args.backend ?? 'openai', variant = args.variant ?? 'strict';
  if (!['openai', 'codex'].includes(backend)) throw new Error('backend must be openai or codex');
  if (!['strict', 'baseline'].includes(variant)) throw new Error('variant must be strict or baseline');
  const { evidence, cases: allCases, hashes } = await loadInputs();
  const cases = args.case ? allCases.filter((c) => c.case_id === args.case) : allCases;
  if (!cases.length) throw new Error('Unknown case ID');
  if (!args.prepare && !args.model) throw new Error('Pass --model explicitly; use one model for all cases.');
  const out = resolve(ROOT, args.out ?? (args.prepare ? `prepared/${variant}` : `results/${new Date().toISOString().replaceAll(':', '-')}-${variant}`));
  await mkdir(dirname(out), { recursive: true });
  await mkdir(out); // Refuse to overwrite a prior run.
  const workdir = backend === 'codex' && !args.prepare ? await mkdtemp(join(tmpdir(), 'kaspi-evidence-')) : null;
  const schemaPath = join(out, 'response.schema.json');
  await writeFile(schemaPath, JSON.stringify(SCHEMA, null, 2) + '\n');
  const manifest = { started_at: new Date().toISOString(), backend, model: args.model ?? null,
    variant, prepared_only: Boolean(args.prepare), ...hashes, node_version: process.version,
    isolation: 'One fresh request/process per case. No previous response or expected label in model input.',
    source_provenance: 'User-supplied manual text excerpts; PDFs not parsed or independently verified.',
    response_format: 'Same JSON schema for both prompt variants.' };
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const records = [];
  let actualModel;
  for (const c of cases) {
    const visibleSources = c.visible_source_ids.split('|').map((id) => evidence.find((s) => s.source_id === id));
    // Deliberately pass only claim and the selected excerpts into the prompt builder.
    const prompt = buildPrompt(c.claim, visibleSources, variant);
    await writeFile(join(out, `case-${c.case_id}.prompt.txt`), prompt + '\n');
    if (args.prepare) continue;
    const record = { case_id: c.case_id, expected_verdict: c.expected_verdict,
      visible_source_ids: c.visible_source_ids, prompt_sha256: sha256(prompt),
      status: 'ERROR', actual_verdict: null, verdict_correct: null, citations_correct: null,
      semantic_review: 'NOT_REVIEWED' };
    try {
      const response = backend === 'openai' ? await requestOpenAI(prompt, args.model)
        : await requestCodex(prompt, args.model, schemaPath, workdir);
      await writeFile(join(out, `case-${c.case_id}.raw.json`), JSON.stringify(response, null, 2) + '\n');
      if (response.isolation_error) throw new Error(response.isolation_error);
      if (actualModel && response.actual_model !== actualModel) throw new Error('Model identity changed between cases');
      actualModel = response.actual_model;
      let answer;
      try { answer = JSON.parse(response.text); }
      catch { throw new Error('Model response is not valid JSON; raw answer preserved'); }
      Object.assign(record, { status: 'COMPLETED', actual_verdict: answer.verdict,
        verdict_correct: answer.verdict === c.expected_verdict, answer,
        ...checkAnswer(answer, visibleSources) });
      await writeFile(join(out, `case-${c.case_id}.answer.json`), JSON.stringify(answer, null, 2) + '\n');
    } catch (error) { record.error = error.message; }
    records.push(record);
    // Save after every case, including request failures. Never turn an error into an abstention.
    await writeFile(join(out, 'results.json'), JSON.stringify(records, null, 2) + '\n');
    const columns = ['case_id', 'expected_verdict', 'actual_verdict', 'verdict_correct', 'citations_correct', 'status', 'semantic_review', 'error'];
    await writeFile(join(out, 'results.csv'), [columns.join(','), ...records.map((r) => columns.map((key) => csvCell(r[key])).join(','))].join('\n') + '\n');
    console.log(`Case ${c.case_id}: ${record.status}; verdict=${record.actual_verdict ?? 'unavailable'}; citations=${record.citations_correct ?? 'unavailable'}`);
  }
  manifest.finished_at = new Date().toISOString();
  manifest.actual_model = actualModel ?? null;
  manifest.completed = records.filter((r) => r.status === 'COMPLETED').length;
  manifest.errors = records.filter((r) => r.status === 'ERROR').length;
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`${args.prepare ? 'Prepared prompts' : 'Run saved'}: ${out}`);
  if (records.some((r) => r.status === 'ERROR')) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
