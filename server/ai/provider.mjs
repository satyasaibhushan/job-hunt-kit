import { spawn as spawnProcess } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TrackerError } from '../tracker/model.mjs';

export const DEFAULT_MODEL = 'gpt-4.1-mini';
async function onPath(command, env) {
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    try { await access(path.join(dir, command), constants.X_OK); return true; } catch {}
  }
  return false;
}
// Detection order: AI_PROVIDER override, then the claude CLI, then the codex CLI, then OpenAI when a key is set.
// Local CLIs reuse the user's own sign-in, so no API key is needed.
export const providers = ['off', 'claude', 'codex', 'openai'];
export function createProvider({env = process.env, fetch: fetchFn = globalThis.fetch, spawn = spawnProcess, hasCommand = command => onPath(command, env)} = {}) {
  async function status() {
    const override = env.AI_PROVIDER;
    if (override && !providers.includes(override)) throw new TrackerError('Unknown AI provider.', 503);
    let provider = override;
    if (!provider) provider = await hasCommand('claude') ? 'claude' : await hasCommand('codex') ? 'codex' : env.OPENAI_API_KEY ? 'openai' : 'off';
    const ready = provider === 'off' ? false : provider === 'openai' ? Boolean(env.OPENAI_API_KEY) : await hasCommand(provider);
    return {enabled: ready, provider};
  }
  // Pasted postings are untrusted text, so the CLI starts in an empty folder with no tools rather than in the repository.
  function run(command, args, input, cwd, envPattern) {
    return new Promise((resolve, reject) => {
      const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => envPattern.test(key)));
      const child = spawn(command, args, {stdio: ['pipe', 'pipe', 'ignore'], env: childEnv, cwd});
      const chunks = [];
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 120000);
      child.stdout?.on('data', chunk => chunks.push(chunk));
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); code === 0 && !timedOut ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new Error('provider failed')); });
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  }
  async function complete({system, user, schema, name}) {
    const selected = await status();
    if (!selected.enabled) throw new TrackerError('AI is not configured.', 503);
    try {
      let output;
      if (selected.provider === 'openai') {
        const response = await fetchFn('https://api.openai.com/v1/responses', {
          method: 'POST', headers: {'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}`},
          body: JSON.stringify({model: env.AI_MODEL || DEFAULT_MODEL, input: [{role: 'system', content: system}, {role: 'user', content: user}], text: {format: {type: 'json_schema', name, strict: true, schema}}})
        });
        if (!response.ok) throw new Error('provider failed');
        const data = await response.json();
        output = data.output?.flatMap(item => item.content ?? []).find(item => item.type === 'output_text')?.text;
      } else {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'job-hunt-kit-ai-'));
        try {
          if (selected.provider === 'claude') {
            const args = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--system-prompt', system,
              '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', ...(env.AI_MODEL ? ['--model', env.AI_MODEL] : [])];
            const result = JSON.parse(await run('claude', args, user, dir, /^(?:PATH|HOME|USER|LOGNAME|TMPDIR|ANTHROPIC_.*|CLAUDE_.*|XDG_.*)$/));
            if (result.is_error) throw new Error('provider failed');
            output = result.structured_output !== undefined ? JSON.stringify(result.structured_output) : result.result;
          } else {
            const schemaFile = path.join(dir, 'schema.json');
            const outputFile = path.join(dir, 'output.json');
            await writeFile(schemaFile, JSON.stringify(schema));
            // Codex merges MCP tables, so an empty override alone leaves user servers configured.
            const args = ['exec', '--ignore-user-config', '-c', 'mcp_servers={}', '--skip-git-repo-check', '-s', 'read-only', '--output-schema', schemaFile, '-o', outputFile, ...(env.AI_MODEL ? ['-m', env.AI_MODEL] : []), '-'];
            await run('codex', args, `${system}\n\n${user}`, dir, /^(?:PATH|HOME|CODEX_.*|XDG_.*)$/);
            output = await readFile(outputFile, 'utf8');
          }
        } finally { await rm(dir, {recursive: true, force: true}); }
      }
      return JSON.parse(output);
    } catch { throw new TrackerError('AI request failed. Try again.', 502); }
  }
  async function model() {
    if (env.AI_MODEL) return env.AI_MODEL;
    const {provider} = await status();
    return provider === 'openai' ? DEFAULT_MODEL : provider;
  }
  return {status, complete, model};
}
