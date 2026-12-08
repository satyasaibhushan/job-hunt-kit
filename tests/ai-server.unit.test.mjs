import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createProvider, DEFAULT_MODEL } from '../server/ai/provider.mjs';
import { extractFields, parseClaims, runTask, validateExtraction, validateFit } from '../server/ai/tasks.mjs';
import { handle } from '../server/tracker/http.mjs';

process.env.PROFILE_DIR = path.join(import.meta.dirname, 'fixtures/profile');

const has = (...names) => async command => names.includes(command);
test('provider detection prefers claude, then codex, then OpenAI, else off', async () => {
  assert.deepEqual(await createProvider({env: {}, hasCommand: has('claude', 'codex')}).status(), {enabled: true, provider: 'claude'});
  assert.deepEqual(await createProvider({env: {OPENAI_API_KEY: 'secret'}, hasCommand: has('codex')}).status(), {enabled: true, provider: 'codex'});
  assert.deepEqual(await createProvider({env: {OPENAI_API_KEY: 'secret'}, hasCommand: has()}).status(), {enabled: true, provider: 'openai'});
  assert.deepEqual(await createProvider({env: {}, hasCommand: has()}).status(), {enabled: false, provider: 'off'});
});
test('AI_PROVIDER overrides detection and reports a missing tool as disabled', async () => {
  assert.deepEqual(await createProvider({env: {AI_PROVIDER: 'codex'}, hasCommand: has('claude', 'codex')}).status(), {enabled: true, provider: 'codex'});
  assert.deepEqual(await createProvider({env: {AI_PROVIDER: 'off'}, hasCommand: has('claude')}).status(), {enabled: false, provider: 'off'});
  assert.deepEqual(await createProvider({env: {AI_PROVIDER: 'claude'}, hasCommand: has()}).status(), {enabled: false, provider: 'claude'});
  assert.deepEqual(await createProvider({env: {AI_PROVIDER: 'openai'}, hasCommand: has('claude')}).status(), {enabled: false, provider: 'openai'});
  await assert.rejects(createProvider({env: {AI_PROVIDER: 'other'}, hasCommand: has()}).status(), {status: 503});
});
test('detection looks for the CLIs on PATH', async () => {
  assert.deepEqual(await createProvider({env: {PATH: ''}}).status(), {enabled: false, provider: 'off'});
});
test('model names the CLI, the OpenAI default, or the AI_MODEL override', async () => {
  assert.equal(await createProvider({env: {}, hasCommand: has('claude')}).model(), 'claude');
  assert.equal(await createProvider({env: {OPENAI_API_KEY: 'secret'}, hasCommand: has()}).model(), DEFAULT_MODEL);
  assert.equal(await createProvider({env: {AI_MODEL: 'custom'}, hasCommand: has('codex')}).model(), 'custom');
});
test('Claude runs print mode with no tools, no MCP servers and a filtered environment', async () => {
  let argsSeen; let options; let prompt;
  const spawn = (cmd, args, opts) => {
    assert.equal(cmd, 'claude'); argsSeen = args; options = opts;
    const child = new EventEmitter(); child.stdin = new EventEmitter(); child.stdout = new EventEmitter();
    child.stdin.end = value => { prompt = value; child.stdout.emit('data', Buffer.from(JSON.stringify({is_error: false, structured_output: {ok: true}}))); child.emit('close', 0); };
    return child;
  };
  const allowed = {PATH: '/bin', HOME: '/home/test', ANTHROPIC_API_KEY: 'test-key'};
  const provider = createProvider({env: {...allowed, OPENAI_API_KEY: 'other-key', HTTPS_PROXY: 'test-proxy'}, spawn, hasCommand: has('claude')});
  assert.deepEqual(await provider.complete({system: 'rules', user: 'text', schema: {type: 'object'}, name: 'x'}), {ok: true});
  assert.equal(prompt, 'text');
  assert.equal(argsSeen[argsSeen.indexOf('--system-prompt') + 1], 'rules');
  assert.equal(argsSeen[argsSeen.indexOf('--tools') + 1], '');
  assert.ok(argsSeen.includes('--strict-mcp-config'));
  assert.deepEqual(options.env, allowed);
});
test('OpenAI sends structured output and parses response', async () => {
  let request;
  const provider = createProvider({env: {OPENAI_API_KEY: 'secret'}, fetch: async (url, options) => { request = {url, ...options}; return {ok: true, json: async () => ({output: [{content: [{type: 'output_text', text: '{"ok":true}'}]}]})}; }});
  assert.deepEqual(await provider.complete({system: 'system', user: 'posting', schema: {type: 'object'}, name: 'task'}), {ok: true});
  const body = JSON.parse(request.body);
  assert.equal(body.model, DEFAULT_MODEL); assert.equal(body.text.format.strict, true); assert.equal(body.input[1].content, 'posting');
});
test('Codex runs with an allowlisted environment, no user MCP config, and temporary files', async () => {
  let argsSeen; let options; let prompt; let file;
  const spawn = (cmd, args, opts) => {
    assert.equal(cmd, 'codex'); argsSeen = args; options = opts; file = args[args.indexOf('-o') + 1];
    const child = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdin.end = value => { prompt = value; writeFile(file, '{"ok":true}').then(() => child.emit('close', 0)); };
    return child;
  };
  const allowed = {PATH: '/bin', HOME: '/home/test', CODEX_HOME: '/home/test/.codex', XDG_CONFIG_HOME: '/config'};
  const provider = createProvider({env: {...allowed, AI_PROVIDER: 'codex', TRACKER_STORE: 'test-store', OPENAI_API_KEY: 'test-key', HTTPS_PROXY: 'test-proxy'}, spawn, hasCommand: has('codex')});
  assert.deepEqual(await provider.complete({system: 'rules', user: 'text', schema: {}, name: 'x'}), {ok: true});
  assert.match(prompt, /rules\n\ntext/); assert.ok(argsSeen.includes('--output-schema'));
  assert.ok(argsSeen.includes('--ignore-user-config'));
  assert.equal(argsSeen[argsSeen.indexOf('-c') + 1], 'mcp_servers={}');
  assert.deepEqual(options.env, allowed);
  assert.equal(options.cwd, path.dirname(file));
  await assert.rejects(() => import('node:fs/promises').then(fs => fs.access(file)));
});
test('AI task errors hide ledger and provider internals but preserve tracker validation errors', async () => {
  const provider = {status: async () => ({enabled: true, provider: 'codex'})};
  const fail = async () => { throw new Error('private path'); };
  const expected = {status: 502, message: 'AI request failed. Try again.'};
  const input = {requirements: 'x', skills: '', description: '', fit: {}};
  await assert.rejects(runTask('explain-fit', input, provider, {readLedger: fail}), expected);
  await assert.rejects(runTask('extract', {text: 'Posting'}, {...provider, status: fail}), expected);
  await assert.rejects(runTask('extract', {text: 'Posting'}, {...provider, complete: fail}), expected);
  await assert.rejects(runTask('extract', {text: ''}, provider), {status: 400, message: 'Paste a job posting.'});
});
test('extraction drops non-verbatim fields and preserves original text', () => {
  const result = Object.fromEntries(extractFields.map(field => [field, '']));
  Object.assign(result, {company: 'ACME\n Labs', role: 'Engineer', pay: '$100'});
  const checked = validateExtraction(result, 'Acme Labs needs an engineer.');
  assert.equal(checked.fields.company, 'ACME\n Labs'); assert.equal(checked.fields.pay, '');
  assert.deepEqual(checked.leftEmpty, ['pay']); assert.equal(checked.fields.description, 'Acme Labs needs an engineer.');
});
test('claim parsing limits evidence and removes unknown IDs', () => {
  const claims = parseClaims('### C01 | Work\nContribution: Built it.\nStatus: UAT.\nEvidence: secret\n## Personal\n### P01 | Project\nStatus: Live.');
  assert.equal(claims.length, 2); assert.equal(claims[1].id, 'P01'); assert.doesNotMatch(claims[0].text, /secret/);
  const fit = validateFit({summary: 's', requirements: [{text: 'x', verdict: 'met', claims: ['C01', 'C99'], note: 'n'}]}, claims);
  assert.deepEqual(fit.requirements[0].claims, ['C01']);
  assert.throws(() => validateFit({summary: 's', requirements: [{text: 'x', verdict: 'yes', claims: [], note: 'n'}]}, claims));
});
test('task sends only ledger claim lines and filters unavailable claims', async () => {
  let sent;
  const provider = {status: async () => ({enabled: true, provider: 'codex'}), model: () => 'codex', complete: async request => { sent = request; return {requirements: [{text: 'x', verdict: 'partial', claims: ['C01', 'C99'], note: 'n'}], summary: 's'}; }};
  const result = await runTask('explain-fit', {requirements: 'x', skills: '', description: '', fit: {}}, provider, {readLedger: async () => '### C01 | Claim\nContribution: Work.\nStatus: UAT.\nEvidence: private'});
  assert.deepEqual(result.requirements[0].claims, ['C01']); assert.doesNotMatch(sent.user, /private/);
});
test('explain-fit gives the model the role, its location and the stated preferences from the screening profile', async () => {
  let sent;
  const provider = {status: async () => ({enabled: true, provider: 'codex'}), model: () => 'codex', complete: async request => { sent = request; return {requirements: [], summary: 's'}; }};
  await runTask('explain-fit', {role: 'Backend Engineer', location: 'Bengaluru', experience: '3-5 years', requirements: 'x', skills: '', description: '', fit: {}}, provider, {readLedger: async () => '### C01 | Claim\nStatus: UAT.'});
  const user = JSON.parse(sent.user);
  assert.equal(user.role, 'Backend Engineer'); assert.equal(user.location, 'Bengaluru');
  assert.equal(user.candidate.experienceStart, '2021-03-01');
  assert.ok(user.candidate.preferredLocations.includes('Pune'));
  assert.ok(user.candidate.targetTitles.length > 0);
});
test('AI HTTP routes authorize, limit input and do not mutate', async () => {
  const provider = {status: async () => ({enabled: true, provider: 'codex'}), model: () => 'codex', complete: async () => Object.fromEntries(extractFields.map(field => [field, '']))};
  async function request(method, url, body, headers = {}) {
    const req = {method, url, body, headers: {host: 'localhost:4317', origin: 'http://localhost:4317', 'x-tracker-client': 'browser', 'content-type': 'application/json', ...headers}};
    const res = {setHeader() {}, end(value) { this.value = JSON.parse(value); }};
    await handle(req, res, {mutate() { throw Error('must not write'); }}, {aiProvider: provider}); return res;
  }
  assert.deepEqual((await request('GET', '/api/tracker?ai=status')).value, {enabled: true, provider: 'codex'});
  assert.equal((await request('POST', '/api/tracker?ai=extract', {text: 'A role'})).value.fields.description, 'A role');
  assert.equal((await request('POST', '/api/tracker?ai=extract', {text: 'a'.repeat(60001)})).statusCode, 413);
  assert.equal((await request('GET', '/api/tracker?ai=status', undefined, {'x-tracker-client': 'other'})).statusCode, 403);
});
