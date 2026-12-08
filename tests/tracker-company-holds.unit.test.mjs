import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { exportCompanyHolds } from '../server/tracker/company-holds.mjs';
import { handle } from '../server/tracker/http.mjs';
import { tracker } from '../server/tracker/service.mjs';
import { openStore } from '../server/tracker/store.mjs';

const profileDir = path.join(import.meta.dirname, 'fixtures/profile');
process.env.PROFILE_DIR = profileDir;

const queue = 'Major company hold';
const globexId = 'JB-00000000-0000-4000-8000-000000000001';
const initechId = 'JB-00000000-0000-4000-8000-000000000002';
const globex = {company: 'Globex', role: 'Engineer', stage: 'Not applied'};
const record = (id, data) => ({id, data, source: {}, version: 3, created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z'});

const dirs = [];
test.after(() => Promise.all(dirs.map(dir => rm(dir, {recursive: true, force: true}))));

async function fixture(...jobs) {
  const dir = await mkdtemp(path.join(tmpdir(), 'job-hunt-kit-holds-test-'));
  dirs.push(dir);
  const file = path.join(dir, 'jobs.json');
  await writeFile(file, JSON.stringify({format: 1, jobs, requests: {}, events: [], nextEventId: 1}));
  const stored = async () => JSON.parse(await readFile(file, 'utf8'));
  return {service: tracker(openStore(file)), stored};
}

const version = exportCompanyHolds().version;
const scope = (...jobIds) => ({version, jobIds});
const update = (id, patch, holdManifest) => ({action: 'update', requestId: randomUUID(), id, version: 3, patch, holdManifest});
const csv = (...rows) => ['Record ID,Employer,Role,Queue', ...rows.map(([id, company]) => `${id},${company},Engineer,${queue}`)].join('\n');
const importHolds = (csv, holdManifest) => ({action: 'import', requestId: randomUUID(), csv, holdManifest});

test('CLI and local tracker API export the same manifest version and exact IDs', async () => {
  const cli = JSON.parse(execFileSync(process.execPath, ['scripts/tracker/cli.mjs', 'export-holds'], {
    encoding: 'utf8', env: {...process.env, PROFILE_DIR: profileDir},
  }));
  assert.equal(cli.version, 3);
  assert.deepEqual(cli.jobIds, cli.companies.flatMap(company => company.jobIds));
  assert.equal(cli.jobIds.length, new Set(cli.jobIds).size);
  assert.ok(cli.jobIds.includes(initechId));
  let response;
  await handle({
    method: 'GET', url: '/api/tracker?format=holds', headers: {host: 'localhost:4317', 'x-tracker-client': 'browser'},
  }, {setHeader() {}, end(body) { response = JSON.parse(body); }}, tracker(openStore(path.join(tmpdir(), `job-hunt-kit-${randomUUID()}.json`))));
  assert.deepEqual(response, cli);
});

test('the shared update path applies and releases holds for the exact manifest-scoped posting', async () => {
  const {service} = await fixture(record(globexId, globex), record(initechId, {...globex, company: 'Initech', queue}));
  const applied = await service.mutate(update(globexId, {queue}, scope(globexId)), 'agent');
  const released = await service.mutate(update(initechId, {queue: 'Next run'}, scope(initechId)), 'browser');
  assert.equal(applied.job.queue, queue);
  assert.equal(applied.job.version, 4);
  assert.equal(released.job.queue, 'Next run');
  assert.equal(released.job.stage, 'Not applied');
});

test('aliases in the manifest match the employer name', async () => {
  const {service} = await fixture(record(globexId, {...globex, company: 'Globex Corporation'}));
  const applied = await service.mutate(update(globexId, {queue}, scope(globexId)), 'agent');
  assert.equal(applied.job.queue, queue);
});

test('updates cannot expand a hold to an unlisted company or posting', async () => {
  const cases = [
    record('unapproved', {...globex, company: 'Unapproved employer'}),
    record('other-globex-posting', globex),
    record(globexId, {...globex, company: 'Unapproved employer'}),
  ];
  for (const row of cases) {
    const {service, stored} = await fixture(row);
    await assert.rejects(service.mutate(update(row.id, {queue: ' major  company hold '}, scope(row.id)), 'agent'), /outside the approved manifest/);
    assert.equal((await stored()).jobs[0].version, 3);
  }
  const {service} = await fixture(record(globexId, {...globex, queue}));
  await assert.rejects(service.mutate(update(globexId, {company: 'Unapproved employer'}, scope(globexId)), 'browser'), /outside the approved manifest/);
  await assert.rejects(service.mutate({action: 'create', requestId: randomUUID(), job: {...globex, queue}}, 'agent'), /manifest-approved Record ID/);
});

test('hold writes require a current manifest version and an exact jobIds list', async () => {
  const {service, stored} = await fixture(record(globexId, globex));
  await assert.rejects(service.mutate(update(globexId, {queue}), 'agent'), /require holdManifest/);
  await assert.rejects(service.mutate(update(globexId, {queue}, {...scope(globexId), version: version + 1}), 'agent'), {status: 409});
  for (const jobIds of [undefined, globexId, [], ['wrong'], [globexId, globexId], [globexId, initechId]]) {
    await assert.rejects(service.mutate(update(globexId, {queue}, {version, jobIds}), 'browser'), /exact affected Record IDs/);
  }
  assert.equal((await stored()).jobs[0].version, 3);
});

test('hold imports validate exactly the held CSV IDs and leave the store untouched when refused', async () => {
  const {service, stored} = await fixture();
  const approved = csv([globexId, 'Globex'], [initechId, 'Initech']);
  const mixed = approved + '\nordinary,Unlisted employer,Engineer,Next run';
  for (const ids of [[globexId], [globexId, globexId], [globexId, 'other'], [globexId, initechId, 'ordinary']]) {
    await assert.rejects(service.mutate(importHolds(mixed, scope(...ids)), 'agent'), /exact affected Record IDs/);
  }
  await assert.rejects(service.mutate(importHolds(approved, {...scope(globexId, initechId), version: version + 1}), 'agent'), {status: 409});
  await assert.rejects(service.mutate(importHolds(mixed), 'agent'), /require holdManifest/);
  await assert.rejects(service.mutate(importHolds(csv([globexId, 'Unapproved employer']), scope(globexId)), 'agent'), /outside the approved manifest/);
  assert.equal((await stored()).jobs.length, 0);
  assert.deepEqual(await service.mutate(importHolds(mixed, scope(initechId, globexId)), 'agent'), {imported: 3, skipped: 0});
});

test('ordinary edits and snapshots still work for previously stored holds', async () => {
  const legacyId = 'legacy-held';
  const {service} = await fixture(record(legacyId, {...globex, queue}));
  const edited = await service.mutate(update(legacyId, {notes: 'Updated note'}), 'browser');
  assert.equal(edited.job.queue, queue);
  assert.equal(edited.job.notes, 'Updated note');
  assert.deepEqual(await service.mutate(importHolds(csv([legacyId, 'Globex'])), 'agent'), {imported: 0, skipped: 1});
});

test('with holds switched off nothing can be moved into the hold queue', async () => {
  const off = await mkdtemp(path.join(tmpdir(), 'job-hunt-kit-holds-off-'));
  dirs.push(off);
  await writeFile(path.join(off, 'holds.json'), JSON.stringify({enabled: false, version: 1, companies: []}));
  process.env.PROFILE_DIR = off;
  try {
    assert.deepEqual(exportCompanyHolds().jobIds, []);
    const {service} = await fixture(record(globexId, globex));
    await assert.rejects(service.mutate(update(globexId, {queue}, {version: 1, jobIds: [globexId]}), 'agent'), /turned off/);
    const edited = await service.mutate(update(globexId, {notes: 'Still editable'}), 'browser');
    assert.equal(edited.job.notes, 'Still editable');
  } finally {
    process.env.PROFILE_DIR = profileDir;
  }
});
