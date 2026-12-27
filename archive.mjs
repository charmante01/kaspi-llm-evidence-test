// Publish a complete batch in two compact transcripts. Replay verifies both copies.
import { mkdir } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { ROOT, readJSON, readText } from './lib/data.mjs';
import { createOutput, json, replay, saveComparison, saveRun, write } from './lib/experiment.mjs';

export async function archiveBatch(source, out, retries) {
  const { directories, storage } = await readJSON(join(source, 'batch.json'));
  if (storage) throw new Error('Expected an unpacked batch');
  const runs = await replay([source]);
  await createOutput(out);
  for (const [i, name] of directories.entries()) {
    const from = join(source, name), to = join(out, name);
    await mkdir(to);
    const { manifest, records } = runs[i];
    const lines = [];
    for (const record of records) {
      const prefix = manifest.trials === 1 ? '' : 'trial-' + record.trial + '.';
      const stem = prefix + 'case-' + record.case_id;
      const prompt = await readText(join(from, stem + '.prompt.txt'));
      const response = await readJSON(join(from, stem + '.raw.json'));
      lines.push(JSON.stringify({ stem, prompt, response }));
    }
    await write(to, 'transcript.jsonl', lines.join('\n') + '\n');
    for (const file of ['manifest.json', 'response.schema.json'])
      await write(to, file, await readText(join(from, file)));
    if (retries) {
      for (const ext of ['json', 'jsonl'])
        await write(to, 'retry.' + ext, await readText(join(retries, name + '.' + ext)));
    }
  }
  const index = { storage: 'jsonl-v1', directories };
  await write(out, 'batch.json', json(index));
  let restored = await replay([out]);
  if (!isDeepStrictEqual(runs, restored)) throw new Error('Packed replay differs from the original batch');
  if (retries) {
    await write(out, 'batch.json', json({ ...index, retries:true }));
    restored = await replay([out]);
  }
  for (const [i, name] of directories.entries())
    await saveRun(join(out, name), restored[i], { compact:true });
  await saveComparison(out, restored);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , source, out, retries] = process.argv;
  if (!source || !out) throw new Error('Usage: node archive.mjs SOURCE_BATCH NEW_DIRECTORY [RETRIES]');
  await archiveBatch(resolve(ROOT, source), resolve(ROOT, out), retries && resolve(ROOT, retries));
  console.log('Verified compact archive:', out);
}
