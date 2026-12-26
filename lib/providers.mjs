import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA } from './protocol.mjs';

export function apiBody(prompt, model) {
  return { model, input: [{ role: 'user', content: prompt }], store: false,
    text: { format: { type: 'json_schema', name: 'evidence_evaluation', strict: true, schema: SCHEMA } } };
}

async function openai(prompt, model) {
  if (!process.env.OPENAI_API_KEY) throw new Error('Missing OPENAI_API_KEY');
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', signal: AbortSignal.timeout(180_000),
    headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(apiBody(prompt, model)),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  if (data.status !== 'completed' || !data.model) throw new Error('Incomplete provider response');
  const text = data.output.flatMap(item => item.content ?? []).filter(p => p.type === 'output_text')
    .map(p => p.text).join('');
  if (!text) throw new Error('No assistant output');
  return { text, actual_model: data.model, usage: data.usage };
}

export function parseCodex(log, model) {
  const events = log.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const allowed = ['agent_message', 'reasoning', 'plan', 'todo_list'];
  if (events.some(e => !['thread.started', 'turn.started', 'turn.completed'].includes(e.type) &&
      !(['item.started', 'item.updated', 'item.completed'].includes(e.type) && allowed.includes(e.item?.type))))
    throw new Error('Unexpected CLI event or tool use');
  const end = events.filter(e => e.type === 'turn.completed');
  const messages = events.filter(e => e.type === 'item.completed' && e.item?.type === 'agent_message');
  if (end.length !== 1 || messages.length !== 1 || typeof messages[0].item.text !== 'string')
    throw new Error('Expected a single completed CLI answer');
  return { text: messages[0].item.text, actual_model: model, model_identity: 'requested only', usage: end[0].usage };
}

async function codex(prompt, model) {
  const dir = await mkdtemp(join(tmpdir(), 'evidence-'));
  try {
    await writeFile(join(dir, 'schema.json'), JSON.stringify(SCHEMA));
    const args = ['exec', '--strict-config', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--cd', dir, '--model', model, '-c', 'project_doc_max_bytes=0',
      '--disable', 'shell_tool', '--web-search', 'disabled', '--no-read-memories', '--no-subagents',
      '--output-schema', 'schema.json', '--json', '-'];
    const log = await new Promise((resolve, reject) => {
      const child = spawn(process.env.CODEX_BINARY || 'codex', args, {
        cwd: dir, windowsHide: true, timeout: 180_000, stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '';
      let diagnostic = '';
      child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-4096); });
      child.on('error', () => reject(new Error('Cannot start Codex CLI')));
      child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
      child.stdin.on('error', () => reject(new Error('CLI input failed')));
      child.on('close', code => {
        if (code === 0) return resolve(output);
        const info = diagnostic + output;
        const kind = /usage limit|quota|rate.limit|429/i.test(info) ? 'usage limit'
          : /unauthorized|authentication|login required|401/i.test(info) ? 'authentication'
          : /unsupported model|model .*not supported|model_not_found/i.test(info) ? 'model unavailable'
          : /unexpected argument|unrecognized|unknown feature/i.test(info) ? 'configuration'
          : 'failed or timed out';
        reject(new Error('CLI ' + kind));
      });
      child.stdin.end(prompt);
    });
    return parseCodex(log, model);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const providers = { openai, codex };
