import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { tracker } from '../server/tracker/service.mjs';
import { openStore } from '../server/tracker/store.mjs';

const run = promisify(execFile);
const repo = path.join(import.meta.dirname, '..');
const profileDir = path.join(import.meta.dirname, 'fixtures/profile');
process.env.PROFILE_DIR = profileDir;

const dirs = [];
test.after(() => Promise.all(dirs.map(dir => rm(dir, {recursive: true, force: true}))));
async function tempStore(options) {
  const dir = await mkdtemp(path.join(tmpdir(), 'job-hunt-kit-store-test-'));
  dirs.push(dir);
  const store = openStore(path.join(dir, 'jobs.json'), options);
  return {dir, store, service: tracker(store), stored: async () => JSON.parse(await readFile(store.file, 'utf8'))};
}
const create = (company, requestId = randomUUID()) => ({action: 'create', requestId, job: {company, role: 'Engineer'}});

test('a missing store file reads as an empty tracker', async () => {
  const {service, dir} = await tempStore();
  assert.deepEqual((await service.list()).jobs, []);
  assert.deepEqual(await readdir(dir), []);
});

test('replaying a requestId returns the saved result without a second write', async () => {
  const {service, stored} = await tempStore();
  const command = create('Replay fixture');
  const first = await service.mutate(command, 'agent');
  const before = await stored();
  const replay = await service.mutate(command, 'agent');
  assert.deepEqual(replay, JSON.parse(JSON.stringify(first)));
  assert.deepEqual(await stored(), before);
  assert.equal(before.jobs.length, 1);
  assert.equal(before.events.length, 1);
  assert.equal(Object.keys(before.requests).length, 1);
  await assert.rejects(service.mutate({...command, job: {company: 'Other', role: 'Engineer'}}, 'agent'), {status: 409});
  await assert.rejects(service.mutate(command, 'browser'), {status: 409}, 'a different actor is a different command');
});

test('an update against a stale version is refused with 409 and changes nothing', async () => {
  const {service, stored} = await tempStore();
  const {job} = await service.mutate(create('Version fixture'), 'agent');
  await service.mutate({action: 'update', requestId: randomUUID(), id: job.id, version: 1, patch: {notes: 'First'}}, 'browser');
  const before = await stored();
  await assert.rejects(
    service.mutate({action: 'update', requestId: randomUUID(), id: job.id, version: 1, patch: {notes: 'Stale'}}, 'agent'),
    {status: 409, message: /changed since you opened it/});
  assert.deepEqual(await stored(), before);
  assert.equal((await service.detail(job.id)).job.notes, 'First');
});

test('writes replace the file atomically and leave no temp or lock files behind', async () => {
  const {dir, store, service, stored} = await tempStore();
  await service.mutate(create('Atomic fixture'), 'agent');
  const before = await stored();
  await assert.rejects(store.transaction(state => { state.jobs = []; throw new Error('Interrupted mid-change'); }), /Interrupted/);
  assert.deepEqual(await stored(), before, 'a failed transaction keeps the previous file');
  await assert.rejects(service.mutate({...create('Invalid'), job: {company: 'Invalid', role: 'Engineer', url: 'javascript:alert(1)'}}, 'agent'), {status: 400});
  assert.deepEqual(await stored(), before);
  assert.deepEqual(await readdir(dir), ['jobs.json']);
});

test('a lock left by a dead process is cleared; a live one times out with 503', async () => {
  const {store, service} = await tempStore({lockTimeoutMs: 100});
  await writeFile(`${store.file}.lock`, '999999999\n');
  await service.mutate(create('After a crash'), 'agent');
  await writeFile(`${store.file}.lock`, `${process.pid}\n`);
  await assert.rejects(service.mutate(create('Blocked'), 'agent'), {status: 503, message: /Retry the same command/});
  await rm(`${store.file}.lock`);
  assert.equal((await service.list()).jobs.length, 1);
});

test('a corrupt store file is reported instead of overwritten', async () => {
  const {store, service} = await tempStore();
  await writeFile(store.file, '{"jobs": [');
  await assert.rejects(service.mutate(create('Corrupt'), 'agent'), {status: 500});
  assert.equal(await readFile(store.file, 'utf8'), '{"jobs": [');
});

async function startServer(env) {
  const child = spawn(process.execPath, ['scripts/tracker/server.mjs'], {cwd: repo, env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  await new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => { if (String(chunk).includes('Job tracker:')) resolve(); });
    child.once('exit', code => reject(new Error(`Tracker server exited with ${code}`)));
  });
  return child;
}

test('the CLI and the local server can write the same store at the same time without losing updates', async () => {
  const {dir, stored} = await tempStore();
  const port = 43000 + Math.floor(Math.random() * 2000);
  const env = {TRACKER_STORE: path.join(dir, 'jobs.json'), TRACKER_PORT: String(port), DIST_DIR: dir, PROFILE_DIR: profileDir};
  const server = await startServer(env);
  try {
    const origin = `http://127.0.0.1:${port}`;
    const viaApi = Array.from({length: 12}, (_, i) => fetch(`${origin}/api/tracker`, {
      method: 'POST', body: JSON.stringify(create(`API ${i}`)),
      headers: {'content-type': 'application/json', origin, 'x-tracker-client': 'browser'},
    }).then(async response => { assert.equal(response.status, 200, await response.text()); }));
    const viaCli = Array.from({length: 12}, async (_, i) => {
      const file = path.join(dir, `command-${i}.json`);
      await writeFile(file, JSON.stringify(create(`CLI ${i}`)));
      await run(process.execPath, ['scripts/tracker/cli.mjs', 'command', file], {cwd: repo, env: {...process.env, ...env}});
    });
    await Promise.all([...viaApi, ...viaCli]);
    const state = await stored();
    const companies = state.jobs.map(job => job.data.company).sort();
    assert.equal(companies.length, 24);
    assert.equal(new Set(companies).size, 24);
    assert.equal(state.events.length, 24);
    assert.equal(Object.keys(state.requests).length, 24);
    const leftovers = (await readdir(dir)).filter(name => name.endsWith('.tmp') || name.endsWith('.lock'));
    assert.deepEqual(leftovers, []);
    const listed = await fetch(`${origin}/api/tracker`, {headers: {'x-tracker-client': 'browser'}}).then(response => response.json());
    assert.equal(listed.jobs.length, 24);
  } finally {
    server.kill();
  }
});
