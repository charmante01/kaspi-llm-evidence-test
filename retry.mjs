// A separate pass over failed transport requests. Never retry an observed answer.
import { appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { ROOT, readJSON, readText, sha256 } from './lib/data.mjs';
import { createOutput, json, replay, retryable, write } from './lib/experiment.mjs';
import { providers } from './lib/providers.mjs';

export async function retryFailed(source, out, request = providers.codex) {
  const { directories, storage } = await readJSON(join(source, 'batch.json'));
  if (storage) throw new Error('Expected an unpacked batch');
  const runs = await replay([source]);
  const cli = request === providers.codex
    ? execFileSync(process.env.CODEX_BINARY || 'codex', ['--version'], { encoding:'utf8', windowsHide:true }).trim()
    : runs[0].manifest.backend_version;
  const providerHash = sha256(await readText(join(ROOT, 'lib/providers.mjs')));
  const queues = runs.map(({manifest:m, records}) => {
    if (m.backend !== 'codex' || m.backend_version !== cli || m.node_version !== process.version ||
        m.actual_model !== m.model || !m.concurrent_prompts || !Number.isInteger(m.jobs) || m.jobs < 1 || m.jobs > 8)
      throw new Error('Expected concurrent Codex runs with matching CLI, Node and model');
    return records.filter(retryable);
  });
  await createOutput(out);
  let stopped = false;
  async function arm({manifest:m, source_manifest_sha256}, i) {
    const file = directories[i] + '.jsonl';
    await write(out, file, '');
    const details = { source_manifest_sha256, backend_version:cli, provider_sha256:providerHash,
      started_at:new Date().toISOString(), planned:queues[i].length };
    async function attempt(r) {
      const stem = (m.trials === 1 ? '' : 'trial-' + r.trial + '.') + 'case-' + r.case_id;
      const prompt = (await readText(join(source, directories[i], stem + '.prompt.txt'))).slice(0,-1);
      if (sha256(prompt) !== r.prompt_sha256) throw new Error('Prompt changed before retry');
      let response;
      try { response = await request(prompt, m.model); }
      catch (e) {
        response = { error: /^CLI (failed or timed out|authentication|usage limit|input failed)$/.test(e.message)
          ? e.message : 'Provider request failed' };
      }
      if (!response.error && response.actual_model !== m.model) throw new Error('Unexpected model on retry');
      return { stem, prompt_sha256:r.prompt_sha256, response };
    }
    for (let offset = 0; !stopped && offset < queues[i].length;) {
      const rows = await Promise.all(queues[i].slice(offset, offset + (offset ? m.jobs : 1)).map(attempt));
      await appendFile(join(out,file), rows.map(row => JSON.stringify(row) + '\n').join(''));
      offset += rows.length;
      if (request === providers.codex) console.log(m.variant, offset, '/', queues[i].length,
        rows.map(r => r.response.error || 'received').join(', '));
      if (rows.every(r => r.response.error) || rows.some(r => r.response.error === 'CLI usage limit')) stopped = true;
    }
    details.finished_at = new Date().toISOString();
    details.transcript_sha256 = sha256(await readText(join(out,file)));
    await write(out, directories[i] + '.json', json(details));
  }
  await Promise.all(runs.map(arm));
  if (stopped) throw new Error('Stopped retries after service errors. Partial logs retained.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , source, out] = process.argv;
  if (!source || !out) throw new Error('Usage: node retry.mjs SOURCE_BATCH NEW_DIRECTORY');
  await retryFailed(resolve(ROOT,source), resolve(ROOT,out));
}
