import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, readdir, appendFile, writeFile, cp } from 'node:fs/promises';
import { ROOT, readJSON, readText, sha256 } from '../lib/data.mjs';
import { replay, conduct, protectArchive } from '../lib/experiment.mjs';
import { parseArgs } from '../run.mjs';
import { generate } from '../report.mjs';
import { parseCSV } from '../lib/csv.mjs';
import { archiveBatch } from '../archive.mjs';
import { retryFailed } from '../retry.mjs';

const archive = join(ROOT,'results/codex-strict');
async function workspace(t) {
  const out = await mkdtemp(join(tmpdir(),'evidence-test-'));
  t.after(() => rm(out, {recursive:true,force:true}));
  return out;
}
const cli = (...args) => execFileSync(process.execPath,args,{cwd:ROOT,encoding:'utf8',
  env:{...process.env, OPENAI_API_KEY:'', CODEX_BINARY:'disabled-for-offline-tests'},stdio:'pipe'});

test('legacy CLI replay reads original raw responses and matches frozen CSV, prompts and review', async t => {
  const dir = join(await workspace(t),'replay');
  cli('run.mjs','--replay',archive,'--out',dir);
  const actual = await readJSON(join(dir,'results.json'));
  const previous = parseCSV(await readText(join(archive,'results.csv')));
  const m = await readJSON(join(dir,'metrics.json'));
  assert.equal(actual.length,5);
  assert.deepEqual(m.confusion_matrix,[[1,0,0],[0,1,0],[0,0,3]]);
  assert.deepEqual([m.correct,m.grounded,m.citations,m.covered,m.required,m.removal.consistent,m.removal.eligible],
    [5,8,8,8,8,2,2]);
  for (const [i,r] of actual.entries()) {
    assert.deepEqual(r.answer,JSON.parse((await readJSON(join(archive,'case-'+r.case_id+'.raw.json'))).text));
    for (const k of ['case_id','expected_verdict','actual_verdict','semantic_review','verdict_correct','citations_correct'])
      assert.equal(String(r[k]),previous[i][k]);
    assert.equal(r.prompt_sha256,sha256((await readText(join(archive,'case-'+r.case_id+'.prompt.txt'))).slice(0,-1)));
  }
  assert.throws(()=>cli('run.mjs','--replay',archive,'--out',dir),/EEXIST/);
  assert.throws(()=>protectArchive(join(archive,'nested')),/read-only/);
});
test('tampered legacy prompt is rejected before scoring', async t => {
  const copy = join(await workspace(t),'archive');
  await cp(archive,copy,{recursive:true});
  await appendFile(join(copy,'case-2.prompt.txt'),'additional excerpt');
  await assert.rejects(replay([copy]),/case-2 prompt/);
});
test('dry runs cover both prompts and repeated models without inference or fabricated results', async t => {
  const out = join(await workspace(t),'plans');
  cli('run.mjs','--prepare','--suite','extended','--variant','both','--model','m1','--model','m2',
    '--trials','2','--case','S02','--out',out);
  const {directories} = await readJSON(join(out,'batch.json'));
  assert.equal(directories.length,4);
  for (const dir of directories) {
    const paths = await readdir(join(out,dir));
    assert.equal(paths.filter(f=>f.endsWith('.prompt.txt')).length,2);
    assert.ok(!paths.some(f => /raw|answer|results|metrics/.test(f)));
    const prompt = await readText(join(out,dir,'trial-2.case-S02.prompt.txt'));
    assert.match(prompt,/"value": 135/);
    assert.doesNotMatch(prompt,/S02|R01|North Mill waste|Kaspi|source_id": "H"|expected_verdict/);
  }
  await assert.rejects(replay([out]),/prepared-only/);
});
test('offline fixtures exercise two models, prompt comparisons, repeated trials and immutable replay', async t => {
  const root = await workspace(t), out = join(root,'batch');
  const args = parseArgs(['--suite','extended','--case','S09','--variant','both','--model','fixture-a',
    '--model','fixture-b','--trials','2','--out',out]);
  let calls = 0;
  const mock = async (prompt, model) => {
    calls++;
    assert.ok(!prompt.includes('S09'));
    const {unit_as_printed,...meter} = JSON.parse(prompt.split('Excerpts:\n')[1])[0];
    const answer = {verdict:'SUPPORTED', reason:'Offline fixture </script><script>alert(1)</script>',
      citations:[{...meter,unit:unit_as_printed}]};
    return {text:JSON.stringify(answer), actual_model:model};
  };
  const runs = await conduct(args,mock);
  assert.equal(calls,8);
  assert.equal(runs.length,4);
  const replayed = await replay([out]);
  assert.deepEqual(replayed.map(r=>r.records),runs.map(r=>r.records));
  const packed = join(root,'packed');
  await archiveBatch(out,packed);
  assert.deepEqual(await replay([packed]),replayed);
  const log = join(packed,'model-1-strict','transcript.jsonl');
  const original = await readText(log);
  await writeFile(log,original.replace('Offline fixture','Altered fixture'));
  await assert.rejects(replay([packed]),/raw hash/);
  await writeFile(log,original.split('\n').slice(1).join('\n'));
  await assert.rejects(replay([packed]),/transcript length/);
  const pairs = await readJSON(join(out,'comparisons.json'));
  assert.equal(pairs.filter(p=>p.compatible).length,4);
  assert.equal(pairs.filter(p=>p.factor==='prompt').length,2);
  const dest = join(root,'report');
  cli('report.mjs','--out',dest,out);
  const figures = (await readdir(dest)).filter(f=>f.startsWith('comparison-') && f.endsWith('.svg'));
  assert.equal(figures.length,2);
  const html = await readText(join(dest,'index.html'));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('\\u003c/script>'));
  const path = join(out,'model-1-strict','trial-2.case-S09.raw.json');
  await appendFile(path,' ');
  await assert.rejects(replay([out]),/raw hash/);
});
test('recovery preserves every returned answer, including invalid JSON, and verifies retry provenance', async t => {
  const root = await workspace(t), out = join(root,'first'), recovery = join(root,'retry');
  const opts = parseArgs(['--backend','codex','--model','fixture','--variant','both','--jobs','2','--out',out]);
  const previous = process.env.CODEX_BINARY;
  process.env.CODEX_BINARY = process.execPath; // version probe only. No model process.
  try {
    await conduct(opts,async (prompt,model) => {
      const rows = JSON.parse(prompt.split('Excerpts:\n')[1]);
      if (rows.length === 1 && rows[0].source_id === 'B') throw new Error('CLI failed or timed out');
      return { actual_model:model, text:'{' };
    });
  } finally {
    if (previous === undefined) delete process.env.CODEX_BINARY;
    else process.env.CODEX_BINARY = previous;
  }
  let calls = 0;
  await retryFailed(out,recovery,async (prompt,model) => {
    calls++;
    return {actual_model:model,text:JSON.stringify({verdict:'SUPPORTED',citations:[],reason:'fixture'})};
  });
  assert.equal(calls,2);
  const dest = join(root,'combined');
  await archiveBatch(out,dest,recovery);
  for (const run of await replay([dest])) {
    assert.deepEqual(run.metrics.requests,{initial:5,initial_errors:1,retried:1,retry_errors:0,total:6});
    assert.equal(run.metrics.statuses.INVALID_JSON,4);
    assert.equal(run.metrics.correct,0);
    assert.equal(run.records[1].initial_error,'CLI failed or timed out');
    assert.equal(run.records[1].actual_verdict,'SUPPORTED');
  }
  assert.equal((await replay([out]))[0].metrics.statuses.ERROR,1);
  const dir = join(dest,'model-1-strict'), log = join(dir,'retry.jsonl');
  const altered = (await readText(log)).replace('case-2','case-1');
  await writeFile(log,altered);
  await assert.rejects(replay([dest]),/retry provenance/);
  const meta = join(dir,'retry.json');
  await writeFile(meta,JSON.stringify({...await readJSON(meta),transcript_sha256:sha256(altered)}));
  await assert.rejects(replay([dest]),/retry slot or prompt/);
});
test('failed and malformed requests survive replay as distinct events, with secrets excluded', async t => {
  const out = join(await workspace(t),'errors');
  const opts = parseArgs(['--model','fixture','--out',out]);
  let i=0;
  const runs = await conduct(opts,async()=>{
    i++;
    if (i===1) throw new Error('sensitive-test-string');
    return {actual_model:i===5?'drift':'fixture',text:['','', '{', 'null', '{"verdict":"SUPPORTED","reason":"fixture","citations":[]}', '{}'][i]};
  });
  const [copy] = await replay([out]);
  assert.deepEqual(copy.metrics,runs[0].metrics);
  assert.deepEqual(copy.metrics.statuses,{ERROR:2,INVALID_JSON:1,INVALID_SCHEMA:1,COMPLETED:1});
  assert.ok(!(await readText(join(out,'case-1.raw.json'))).includes('sensitive-test-string'));
  assert.equal(copy.metrics.scored,1);
  assert.equal(copy.metrics.removal.eligible,0);
  const manifest = await readJSON(join(out,'manifest.json'));
  await writeFile(join(out,'manifest.json'),JSON.stringify({...manifest,dataset_sha256:'wrong'}));
  await assert.rejects(replay([out]),/dataset_sha256/);
});
test('parallel prompt runs preserve case order and replay identity despite out-of-order completion', async t => {
  const out = join(await workspace(t),'concurrent');
  const opts = parseArgs(['--model','offline-test','--variant','both','--jobs','3','--out',out]);
  const active = new Map(), peaks = new Map();
  const runs = await conduct(opts, async (prompt, model) => {
    const arm = prompt.includes('using only') ? 'strict' : 'baseline';
    active.set(arm,(active.get(arm) ?? 0) + 1);
    peaks.set(arm,Math.max(peaks.get(arm) ?? 0,active.get(arm)));
    const rows = JSON.parse(prompt.split('Excerpts:\n')[1]);
    await new Promise(resolve => setTimeout(resolve, rows[0].source_id === 'B' ? 40 : 10));
    active.set(arm,active.get(arm) - 1);
    return { actual_model:model, text:JSON.stringify({
      verdict:'INSUFFICIENT_EVIDENCE',reason:'Offline ordering fixture',citations:[],
    }) };
  });
  const archived = await replay([out]);
  for (const [i,run] of runs.entries()) {
    assert.equal(peaks.get(run.manifest.variant),3);
    assert.equal(run.manifest.concurrent_prompts,true);
    assert.deepEqual(run.records.map(r=>r.case_id),['1','2','3','4','5']);
    assert.deepEqual(run.records,archived[i].records);
  }
  for (const jobs of ['0','-1','2.5','9']) assert.throws(()=>parseArgs(['--prepare','--jobs',jobs]));
});
test('report is deterministic, embeds original evidence and includes no unrun comparisons', async t => {
  const dir = await workspace(t);
  await generate(await replay([archive]),dir);
  const files = await readdir(dir);
  assert.deepEqual(files.sort(),['categories.svg','confusion.svg','index.html','metrics.csv','metrics.json','removal.svg']);
  for (const file of files) {
    const text = await readText(join(dir,file));
    assert.equal(sha256(text),sha256(await readText(join(ROOT,'reports',file))),file);
    assert.doesNotMatch(text,/thread_id|C:\\Users|__DATA__|NaN|undefined%/);
  }
  const html = await readText(join(dir,'index.html'));
  const payload = JSON.parse(html.match(/id="payload">(.+?)<\/script>/)[1]);
  assert.equal(payload[0].records.length,5);
  assert.equal(payload[0].records[1].visible[0].source_id,'B');
  assert.doesNotMatch(html,/<script[^>]+src=|fetch\(/);
});
